// Per-base-cell conservative visible-volume enclosure for model2 published fields.
// Occupied set: scalar>iso ∩ (optional y>floor) ∩ outside fixed hollow-cylinder glass.
// Adaptive dyadic octree precursor for dynamic iso calibration — not point sampling.
// Does not write calibrated iso or mutate the publisher field.

const LVB_F32_MAX: f32 = 3.4028234663852886e38;
const LVB_MIN_NORMAL: f32 = 1.1754943508222875e-38;
const LVB_LOCAL_ABS_MAX: f32 = 4096.0;
const LVB_MAX_NODES: u32 = 262144u;
const LVB_FLAG_INVALID_METADATA: u32 = 1u;
const LVB_FLAG_BAD_NODE: u32 = 2u;

// Exact ABI 112B.
struct LiquidVolumeBoundsParams {
  grid: vec4u,   // nx, ny, nz, subdivisions (power-of-two 1..32)
  policy: vec4u, // cellCount, glassEnabled, floorEnabled, reserved0
  dims: vec4f,   // inner, outer, height, bottomThickness
  rows: array<vec4f, 3>, // row-major 3x4 world-to-glass (canonical f32)
  metric: vec4f, // iso, floorY, 0, 0
}

@group(0) @binding(0) var<uniform> lvb: LiquidVolumeBoundsParams;
@group(0) @binding(1) var<storage, read> lvbField: array<vec4f>; // header8 + nodes
@group(0) @binding(2) var<storage, read_write> lvbCellBounds: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> lvbStatus: array<atomic<u32>>; // 4 words

var<private> lvb_bad: bool = false;

fn lvbFinite(x: f32) -> bool { return abs(x) <= LVB_F32_MAX; }
fn lvbFinite3(v: vec3f) -> bool { return lvbFinite(v.x) && lvbFinite(v.y) && lvbFinite(v.z); }
fn lvbFinite4(v: vec4f) -> bool { return lvbFinite3(v.xyz) && lvbFinite(v.w); }

fn lvbIsNormalOrZero(x: f32) -> bool {
  let mag = bitcast<u32>(x) & 0x7fffffffu;
  return mag == 0u || (mag >= 0x00800000u && mag <= 0x7f7fffffu);
}

fn lvbMarkBad() { lvb_bad = true; }

// Bitcast nextfloat; ±0 maps to ±min_normal (FTZ: no subnormal payloads).
fn lvbNextUp(x: f32) -> f32 {
  let bits = bitcast<u32>(x);
  if ((bits & 0x7fffffffu) == 0u) { return LVB_MIN_NORMAL; }
  if ((bits & 0x7f800000u) == 0x7f800000u) { lvbMarkBad(); return x; }
  if (x > 0.0) {
    let n = bits + 1u;
    if ((n & 0x7f800000u) == 0x7f800000u) { lvbMarkBad(); return bitcast<f32>(0x7f7fffffu); }
    return bitcast<f32>(n);
  }
  let n = bits - 1u;
  if ((n & 0x7fffffffu) != 0u && (n & 0x7f800000u) == 0u) { return 0.0; }
  return bitcast<f32>(n);
}

fn lvbNextDown(x: f32) -> f32 {
  let bits = bitcast<u32>(x);
  if ((bits & 0x7fffffffu) == 0u) { return -LVB_MIN_NORMAL; }
  if ((bits & 0x7f800000u) == 0x7f800000u) { lvbMarkBad(); return x; }
  if (x > 0.0) {
    let n = bits - 1u;
    if ((n & 0x7fffffffu) != 0u && (n & 0x7f800000u) == 0u) { return 0.0; }
    return bitcast<f32>(n);
  }
  let n = bits + 1u;
  if ((n & 0x7f800000u) == 0x7f800000u) { lvbMarkBad(); return bitcast<f32>(0xff7fffffu); }
  return bitcast<f32>(n);
}

fn lvbOutward(x: f32, up: bool) -> f32 {
  if (!lvbFinite(x) || !lvbIsNormalOrZero(x)) { lvbMarkBad(); return x; }
  if (x == 0.0) { return select(-LVB_MIN_NORMAL, LVB_MIN_NORMAL, up); }
  return select(lvbNextDown(x), lvbNextUp(x), up);
}

// Outward add: preserve exact 0+x / x+0; cancellation zero → ±min_normal.
fn lvbAdd(a: f32, b: f32, up: bool) -> f32 {
  if (a == 0.0) { return b; }
  if (b == 0.0) { return a; }
  let s = a + b;
  if (!lvbFinite(s)) { lvbMarkBad(); return s; }
  if (s == 0.0) { return select(-LVB_MIN_NORMAL, LVB_MIN_NORMAL, up); }
  if (!lvbIsNormalOrZero(s)) { lvbMarkBad(); return s; }
  return lvbOutward(s, up);
}

// Outward mul: preserve 0*, ±1*; cancellation/underflow zero → ±min_normal.
fn lvbMul(a: f32, b: f32, up: bool) -> f32 {
  if (a == 0.0 || b == 0.0) { return 0.0; }
  if (a == 1.0) { return b; }
  if (b == 1.0) { return a; }
  if (a == -1.0) { return -b; }
  if (b == -1.0) { return -a; }
  let p = a * b;
  if (!lvbFinite(p)) { lvbMarkBad(); return p; }
  if (p == 0.0) { return select(-LVB_MIN_NORMAL, LVB_MIN_NORMAL, up); }
  if (!lvbIsNormalOrZero(p)) { lvbMarkBad(); return p; }
  return lvbOutward(p, up);
}

fn lvbDiv(a: f32, den: f32, up: bool) -> f32 {
  if (den == 1.0) { return a; }
  if (a == 0.0) { return 0.0; }
  if (!(den > 0.0) || !lvbFinite(den)) { lvbMarkBad(); return 0.0; }
  let q = a / den;
  if (!lvbFinite(q)) { lvbMarkBad(); return q; }
  if (q == 0.0) { return select(-LVB_MIN_NORMAL, LVB_MIN_NORMAL, up); }
  if (!lvbIsNormalOrZero(q)) { lvbMarkBad(); return q; }
  // Power-of-two denominators stay exact for normals; otherwise widen.
  if (q * den == a) { return q; }
  return lvbOutward(q, up);
}

fn lvbIsPow2_1_32(v: u32) -> bool {
  return v >= 1u && v <= 32u && (v & (v - 1u)) == 0u;
}

// Canonical sequential f32 lattice: min + f32(step * index).
fn lvbCoord(origin: f32, step: f32, index: u32) -> f32 {
  return origin + (step * f32(index));
}

fn lvbCoordRange(origin: f32, step: f32, index: u32) -> vec2f {
  return vec2f(lvbAdd(origin, lvbMul(step, f32(index), false), false),
    lvbAdd(origin, lvbMul(step, f32(index), true), true));
}

fn lvbNodeIndex(nx: u32, ny: u32, x: u32, y: u32, z: u32) -> u32 {
  return (z * ny + y) * nx + x;
}

fn lvbMetadataOk() -> bool {
  if (arrayLength(&lvbStatus) < 4u) { return false; }
  if (arrayLength(&lvbField) < 8u) { return false; }
  let h0 = lvbField[0];
  let h1 = lvbField[1];
  let h2 = lvbField[2];
  let h3 = lvbField[3];
  let h7 = lvbField[7];
  if (h0.x != 2.0 || h0.y != 1.0 || h1.z != 1.0 || h1.w != 0.0) { return false; }
  if (!lvbFinite4(h0) || !lvbFinite4(h1) || !lvbFinite4(h2) || !lvbFinite4(h3) || !lvbFinite4(h7)) {
    return false;
  }
  if (any(h7 != vec4f(0.0))) { return false; }
  let nx = lvb.grid.x;
  let ny = lvb.grid.y;
  let nz = lvb.grid.z;
  let sub = lvb.grid.w;
  if (f32(nx) != h0.z || f32(ny) != h0.w || f32(nz) != h1.x) { return false; }
  if (nx < 2u || ny < 2u || nz < 2u || nx > 64u || ny > 64u || nz > 64u) { return false; }
  let nodes = nx * ny * nz;
  if (nodes == 0u || nodes > LVB_MAX_NODES) { return false; }
  if (!lvbIsPow2_1_32(sub)) { return false; }
  let cellCount = (nx - 1u) * (ny - 1u) * (nz - 1u);
  if (lvb.policy.x != cellCount) { return false; }
  // Keep the worst-case terminal-work counter strictly below 2^32.
  if (sub == 32u && cellCount > 131071u) { return false; }
  if (lvb.policy.y > 1u || lvb.policy.z > 1u || lvb.policy.w != 0u) { return false; }
  if (lvb.metric.z != 0.0 || lvb.metric.w != 0.0) { return false; }
  if (!lvbFinite(lvb.metric.x) || !lvbFinite(lvb.metric.y)
    || !lvbIsNormalOrZero(lvb.metric.x) || !lvbIsNormalOrZero(lvb.metric.y)) { return false; }
  // min / step / support / particle volume (reader-compatible publication contract).
  // Reject raw subnormals before arithmetic can flush them to zero.
  for (var axis = 0u; axis < 4u; axis++) {
    if (!lvbIsNormalOrZero(h2[axis]) || !lvbIsNormalOrZero(h3[axis])) { return false; }
  }
  if (any(abs(h2.xyz) > vec3f(LVB_LOCAL_ABS_MAX)) || any(h3.xyz <= vec3f(0.0))) { return false; }
  if (!(h2.w >= LVB_MIN_NORMAL) || h2.w > 1.0 || !(h3.w > 0.0) || !lvbFinite(h3.w)) { return false; }
  // Lattice must be strictly increasing under sequential f32 rounding.
  for (var axis = 0u; axis < 3u; axis++) {
    let origin = h2[axis];
    let step = h3[axis];
    let count = select(select(nx, ny, axis == 1u), nz, axis == 2u);
    var prev = lvbCoord(origin, step, 0u);
    if (!lvbFinite(prev) || abs(prev) > LVB_LOCAL_ABS_MAX) { return false; }
    for (var i = 1u; i < count; i++) {
      let c = lvbCoord(origin, step, i);
      if (!lvbFinite(c) || abs(c) > LVB_LOCAL_ABS_MAX || !(c > prev)) { return false; }
      prev = c;
    }
  }
  if (lvb.policy.y == 1u) {
    let d = lvb.dims;
    if (!lvbFinite4(d) || !(d.x > 0.0) || !(d.y > d.x) || !(d.z > d.w) || !(d.w > 0.0)
      || any(d > vec4f(LVB_LOCAL_ABS_MAX))) { return false; }
    for (var r = 0u; r < 3u; r++) {
      let row = lvb.rows[r];
      if (!lvbFinite4(row) || any(abs(row.xyz) > vec3f(1.0)) || abs(row.w) > LVB_LOCAL_ABS_MAX) {
        return false;
      }
      for (var axis = 0u; axis < 4u; axis++) {
        if (!lvbIsNormalOrZero(row[axis])) { return false; }
      }
      for (var other = 0u; other < 3u; other++) {
        let expected = select(0.0, 1.0, r == other);
        if (abs(dot(row.xyz, lvb.rows[other].xyz) - expected) > 2.0e-5) { return false; }
      }
    }
    if (abs(dot(lvb.rows[0].xyz, cross(lvb.rows[1].xyz, lvb.rows[2].xyz)) - 1.0) > 2.0e-5) { return false; }
  }
  if (arrayLength(&lvbField) < 8u + nodes) { return false; }
  if (arrayLength(&lvbCellBounds) < cellCount) { return false; }
  return true;
}

// Positive-weight lerp of point samples. w0=1-t, w1=t with t dyadic in [0,1].
fn lvbPosWeightTerm(w: f32, v: f32, up: bool) -> f32 {
  // w >= 0: upper(w*v) uses w↑ if v>=0 else w↓; lower mirrors.
  if (w == 0.0) { return 0.0; }
  if (w == 1.0) { return v; }
  // w is exact dyadic, not an interval: rounding direction never flips with v.
  return lvbMul(w, v, up);
}

fn lvbLerpWeight(a: f32, b: f32, t: f32, up: bool) -> f32 {
  if (a == b) { return a; }
  if (t == 0.0) { return a; }
  if (t == 1.0) { return b; }
  if (!(t > 0.0) || !(t < 1.0) || !lvbFinite(t)) { lvbMarkBad(); return a; }
  // Power-of-two dyadic t keeps (1-t) exact; otherwise reject (no fake epsilon).
  let w0 = 1.0 - t;
  if (w0 + t != 1.0 || !(w0 > 0.0)) { lvbMarkBad(); return a; }
  return lvbAdd(lvbPosWeightTerm(w0, a, up), lvbPosWeightTerm(t, b, up), up);
}

fn lvbLerp4(a: vec4f, b: vec4f, t: f32, up: bool) -> vec4f {
  return vec4f(lvbLerpWeight(a.x, b.x, t, up), lvbLerpWeight(a.y, b.y, t, up),
    lvbLerpWeight(a.z, b.z, t, up), lvbLerpWeight(a.w, b.w, t, up));
}

// Restrict the tensor once per axis: shared edge bounds replace repeated
// corner evaluations. Nonnegative weights preserve directed lower/upper bounds.
fn lvbScalarExtreme(c: array<f32, 8>, t0: vec3f, t1: vec3f, up: bool) -> f32 {
  let a = vec4f(c[0], c[2], c[4], c[6]);
  let b = vec4f(c[1], c[3], c[5], c[7]);
  let x0 = lvbLerp4(a, b, t0.x, up);
  let x1 = lvbLerp4(a, b, t1.x, up);
  let ya = vec4f(x0.x, x1.x, x0.z, x1.z);
  let yb = vec4f(x0.y, x1.y, x0.w, x1.w);
  let y0 = lvbLerp4(ya, yb, t0.y, up);
  let y1 = lvbLerp4(ya, yb, t1.y, up);
  let za = vec4f(y0.x, y0.y, y1.x, y1.y);
  let zb = vec4f(y0.z, y0.w, y1.z, y1.w);
  let z0 = lvbLerp4(za, zb, t0.z, up);
  let z1 = lvbLerp4(za, zb, t1.z, up);
  if (up) {
    let m = max(z0, z1);
    return max(max(m.x, m.y), max(m.z, m.w));
  }
  let m = min(z0, z1);
  return min(min(m.x, m.y), min(m.z, m.w));
}

fn lvbScalarRange(corners: array<f32, 8>, t0: vec3f, t1: vec3f) -> vec2f {
  return vec2f(lvbScalarExtreme(corners, t0, t1, false),
    lvbScalarExtreme(corners, t0, t1, true));
}

fn lvbChildCoord(x0: f32, x1: f32, t: f32, up: bool) -> f32 {
  return lvbLerpWeight(x0, x1, t, up);
}

fn lvbAffineRange(lo: vec3f, hi: vec3f) -> array<vec2f, 3> {
  var ranges: array<vec2f, 3>;
  for (var row = 0u; row < 3u; row++) {
    let m = lvb.rows[row];
    var rLo = m.w;
    var rHi = m.w;
    for (var axis = 0u; axis < 3u; axis++) {
      let c = m[axis];
      let aLo = select(hi[axis], lo[axis], c >= 0.0);
      let aHi = select(lo[axis], hi[axis], c >= 0.0);
      rLo = lvbAdd(rLo, lvbMul(c, aLo, false), false);
      rHi = lvbAdd(rHi, lvbMul(c, aHi, true), true);
    }
    ranges[row] = vec2f(rLo, rHi);
  }
  return ranges;
}

fn lvbSquareInterval(r: vec2f) -> vec2f {
  if (r.x <= 0.0 && r.y >= 0.0) {
    return vec2f(0.0, max(lvbMul(r.x, r.x, true), lvbMul(r.y, r.y, true)));
  }
  let lo = max(0.0, min(lvbMul(r.x, r.x, false), lvbMul(r.y, r.y, false)));
  let hi = max(lvbMul(r.x, r.x, true), lvbMul(r.y, r.y, true));
  return vec2f(lo, hi);
}

// Squared radial distance is convex under any affine transform. Its maximum
// on the world box occurs at a vertex; keep x/z correlated at each vertex.
fn lvbRadialVertexUpper(spaceLo: vec3f, spaceHi: vec3f) -> f32 {
  var upper = 0.0;
  for (var vertex = 0u; vertex < 8u; vertex++) {
    let point = vec3f(select(spaceLo.x, spaceHi.x, (vertex & 1u) != 0u),
      select(spaceLo.y, spaceHi.y, (vertex & 2u) != 0u),
      select(spaceLo.z, spaceHi.z, (vertex & 4u) != 0u));
    var radial = 0.0;
    for (var radialAxis = 0u; radialAxis < 2u; radialAxis++) {
      let row = lvb.rows[radialAxis * 2u];
      var low = row.w;
      var high = row.w;
      for (var axis = 0u; axis < 3u; axis++) {
        low = lvbAdd(low, lvbMul(row[axis], point[axis], false), false);
        high = lvbAdd(high, lvbMul(row[axis], point[axis], true), true);
      }
      radial = lvbAdd(radial, lvbSquareInterval(vec2f(low, high)).y, true);
    }
    upper = max(upper, radial);
  }
  return upper;
}

// Port of classifyGlassVolumeBox: 1 outside material, 2 inside, 0 mixed.
// Sound vs outward inner²/outer²: only claim whole-box class when intervals force it.
fn lvbClassifyGlass(spaceLo: vec3f, spaceHi: vec3f) -> u32 {
  let ranges = lvbAffineRange(spaceLo, spaceHi);
  let x2 = lvbSquareInterval(ranges[0]);
  let z2 = lvbSquareInterval(ranges[2]);
  let radialLo = max(0.0, lvbAdd(x2.x, z2.x, false));
  let radialHi = lvbAdd(x2.y, z2.y, true);
  let yLo = ranges[1].x;
  let yHi = ranges[1].y;
  let inner = lvb.dims.x;
  let outer = lvb.dims.y;
  let height = lvb.dims.z;
  let bottom = lvb.dims.w;
  let inner2Lo = lvbMul(inner, inner, false);
  let inner2Hi = lvbMul(inner, inner, true);
  let outer2Lo = lvbMul(outer, outer, false);
  let outer2Hi = lvbMul(outer, outer, true);
  // Wholly outside material (boundaries are zero-measure).
  if (yHi <= 0.0 || yLo >= height || radialLo >= outer2Hi
    || (yLo >= bottom && radialHi <= inner2Lo)) { return 1u; }
  // Wholly inside material.
  if (yLo >= 0.0 && yHi <= height && radialHi <= outer2Lo
    && (yHi <= bottom || radialLo >= inner2Hi)) { return 2u; }
  // Disjoint row supports have simultaneously attainable x/z extrema. The
  // vertex bound cannot improve them (identity and single-axis tilts included).
  let correlated = any((lvb.rows[0].xyz != vec3f(0.0)) & (lvb.rows[2].xyz != vec3f(0.0)));
  if (!correlated) { return 0u; }
  // Pay for the correlated bound only when the cheaper test is inconclusive.
  let tightRadialHi = min(radialHi, lvbRadialVertexUpper(spaceLo, spaceHi));
  if (yLo >= bottom && tightRadialHi <= inner2Lo) { return 1u; }
  if (yLo >= 0.0 && yHi <= height && tightRadialHi <= outer2Lo
    && (yHi <= bottom || radialLo >= inner2Hi)) { return 2u; }
  return 0u;
}

// Floor half-space y>floor: 0 excluded, 1 wholly positive, 2 mixed.
fn lvbClassifyFloor(spaceLo: vec3f, spaceHi: vec3f) -> u32 {
  let floorY = lvb.metric.y;
  if (spaceHi.y <= floorY) { return 0u; }
  if (spaceLo.y >= floorY) { return 1u; }
  return 2u;
}

fn lvbEdgeVolume(dxLo: f32, dxHi: f32, dyLo: f32, dyHi: f32, dzLo: f32, dzHi: f32) -> vec2f {
  if (!(dxLo > 0.0) || !(dyLo > 0.0) || !(dzLo > 0.0)
    || !lvbFinite(dxHi) || !lvbFinite(dyHi) || !lvbFinite(dzHi)) {
    lvbMarkBad();
    return vec2f(0.0);
  }
  let lo = lvbMul(lvbMul(dxLo, dyLo, false), dzLo, false);
  let hi = lvbMul(lvbMul(dxHi, dyHi, true), dzHi, true);
  if (!(lo >= 0.0) || !(hi >= lo) || !lvbFinite(lo) || !lvbFinite(hi)) { lvbMarkBad(); }
  return vec2f(max(lo, 0.0), hi);
}

fn lvbBoundCell(cell: u32, lane: u32, metadataValid: bool) -> vec4f {
  lvb_bad = false;
  if (!metadataValid) {
    return vec4f(0.0, 0.0, 0.0, 1.0);
  }
  let nx = lvb.grid.x;
  let ny = lvb.grid.y;
  let sub = lvb.grid.w;
  let cellCount = lvb.policy.x;
  if (cell >= cellCount) { return vec4f(0.0); }

  // One invocation per base cell, x-fast.
  let cx = cell % (nx - 1u);
  let cy = (cell / (nx - 1u)) % (ny - 1u);
  let cz = cell / ((nx - 1u) * (ny - 1u));

  let h2 = lvbField[2];
  let h3 = lvbField[3];
  let iso = lvb.metric.x;
  let glassOn = lvb.policy.y == 1u;
  let floorOn = lvb.policy.z == 1u;

  var corners: array<f32, 8>;
  var nodeOk = true;
  for (var i = 0u; i < 8u; i++) {
    let ix = cx + (i & 1u);
    let iy = cy + ((i >> 1u) & 1u);
    let iz = cz + ((i >> 2u) & 1u);
    let node = lvbField[8u + lvbNodeIndex(nx, ny, ix, iy, iz)];
    if (!lvbFinite4(node) || !lvbIsNormalOrZero(node.x) || any(node.yzw != vec3f(0.0))) { nodeOk = false; }
    corners[i] = node.x;
  }

  var lower = 0.0;
  var upper = 0.0;
  var leafWork = 0u;
  var err = 0.0;

  if (!nodeOk) {
    lvbMarkBad();
  } else {
    var sMin = corners[0];
    var sMax = corners[0];
    for (var i = 1u; i < 8u; i++) {
      sMin = min(sMin, corners[i]);
      sMax = max(sMax, corners[i]);
    }

    let x0i = lvbCoordRange(h2.x, h3.x, cx);
    let x1i = lvbCoordRange(h2.x, h3.x, cx + 1u);
    let y0i = lvbCoordRange(h2.y, h3.y, cy);
    let y1i = lvbCoordRange(h2.y, h3.y, cy + 1u);
    let z0i = lvbCoordRange(h2.z, h3.z, cz);
    let z1i = lvbCoordRange(h2.z, h3.z, cz + 1u);
    let x0 = x0i.x; let x1 = x1i.y;
    let y0 = y0i.x; let y1 = y1i.y;
    let z0 = z0i.x; let z1 = z1i.y;
    if (!(x1 > x0) || !(y1 > y0) || !(z1 > z0)) { lvbMarkBad(); }

    // Nominal edge deltas / volumes — not the expanded coordinate box measure.
    let dxLo = lvbAdd(x1i.x, -x0i.y, false);
    let dxHi = lvbAdd(x1, -x0, true);
    let dyLo = lvbAdd(y1i.x, -y0i.y, false);
    let dyHi = lvbAdd(y1, -y0, true);
    let dzLo = lvbAdd(z1i.x, -z0i.y, false);
    let dzHi = lvbAdd(z1, -z0, true);
    let baseVol = lvbEdgeVolume(dxLo, dxHi, dyLo, dyHi, dzLo, dzHi);

    let spaceLo = vec3f(x0, y0, z0);
    let spaceHi = vec3f(x1, y1, z1);
    var glassBase = 1u;
    var floorBase = 1u;
    if (glassOn) { glassBase = lvbClassifyGlass(spaceLo, spaceHi); }
    if (floorOn) { floorBase = lvbClassifyFloor(spaceLo, spaceHi); }

    if (!lvb_bad && (sMax <= iso || glassBase == 2u || floorBase == 0u)) {
      lower = 0.0;
      upper = 0.0;
      leafWork = 0u;
    } else if (!lvb_bad && sMin >= iso && glassBase == 1u && floorBase == 1u) {
      if (lane == 0u) { lower = baseVol.x; upper = baseVol.y; leafWork = 1u; }
    } else if (!lvb_bad) {
      let subF = f32(sub);
      let tileAxis = min(sub, 4u);
      let tileCount = tileAxis * tileAxis * tileAxis;
      // One lane owns one top tile. Idle lanes contribute zeros to the reduction.
      if (lane < tileCount) {
        let tx = lane % tileAxis;
        let ty = (lane / tileAxis) % tileAxis;
        let tz = lane / (tileAxis * tileAxis);
        let topExt = sub / tileAxis;
        // Morton intervals make each dyadic subtree contiguous. A terminal
        // skips ext^3 leaves; a mixed node halves ext without advancing.
        // At most 1+8+64+512 nodes for topExt<=8; no private stack spills.
        let tileOrigin = vec3u(tx, ty, tz) * topExt;
        let tileLeaves = topExt * topExt * topExt;
        var cursor = 0u;
        var ext = topExt;
        var visits = 0u;
        while (cursor < tileLeaves && !lvb_bad) {
          visits += 1u;
          if (visits > (tileLeaves * 8u - 1u) / 7u || ext == 0u) { lvbMarkBad(); break; }
          let off = tileOrigin + vec3u(
            (cursor & 1u) + ((cursor >> 3u) & 1u) * 2u + ((cursor >> 6u) & 1u) * 4u,
            ((cursor >> 1u) & 1u) + ((cursor >> 4u) & 1u) * 2u + ((cursor >> 7u) & 1u) * 4u,
            ((cursor >> 2u) & 1u) + ((cursor >> 5u) & 1u) * 2u + ((cursor >> 8u) & 1u) * 4u);
          let t0 = vec3f(f32(off.x), f32(off.y), f32(off.z)) / subF;
          let t1 = vec3f(f32(off.x + ext), f32(off.y + ext), f32(off.z + ext)) / subF;
          let cSpaceLo = vec3f(lvbChildCoord(x0i.x, x1i.x, t0.x, false),
            lvbChildCoord(y0i.x, y1i.x, t0.y, false), lvbChildCoord(z0i.x, z1i.x, t0.z, false));
          let cSpaceHi = vec3f(lvbChildCoord(x0i.y, x1i.y, t1.x, true),
            lvbChildCoord(y0i.y, y1i.y, t1.y, true), lvbChildCoord(z0i.y, z1i.y, t1.z, true));
          if (any(cSpaceHi <= cSpaceLo)) { lvbMarkBad(); break; }
          var glass = 1u;
          var floorC = 1u;
          if (glassOn) { glass = lvbClassifyGlass(cSpaceLo, cSpaceHi); }
          if (floorOn) { floorC = lvbClassifyFloor(cSpaceLo, cSpaceHi); }
          var sRange = vec2f(sMin, sMax);
          let maskExcluded = glass == 2u || floorC == 0u;
          if (!maskExcluded && sMin < iso) { sRange = lvbScalarRange(corners, t0, t1); }
          let excluded = maskExcluded || sRange.y <= iso;
          let inside = (sRange.x >= iso) && (glass == 1u) && (floorC == 1u);
          if (!excluded && !inside && ext > 1u) {
            ext /= 2u;
            continue;
          }
          if (!excluded) {
            let splitF = f32(sub / ext);
            let boxVol = lvbEdgeVolume(
              lvbDiv(dxLo, splitF, false), lvbDiv(dxHi, splitF, true),
              lvbDiv(dyLo, splitF, false), lvbDiv(dyHi, splitF, true),
              lvbDiv(dzLo, splitF, false), lvbDiv(dzHi, splitF, true));
            if (inside) {
              lower = max(0.0, lvbAdd(lower, boxVol.x, false));
            }
            upper = lvbAdd(upper, boxVol.y, true);
            leafWork += 1u;
          }
          cursor += ext * ext * ext;
          ext = 1u;
          if (topExt >= 2u && cursor % 8u == 0u) { ext = 2u; }
          if (topExt == 4u && cursor % 64u == 0u) { ext = 4u; }
          if (topExt == 8u && cursor % 64u == 0u) { ext = 4u; }
          if (topExt == 8u && cursor % 512u == 0u) { ext = 8u; }
        }
      }
    }
  }

  if (lvb_bad) {
    err = 2.0;
    if (!lvbFinite(lower) || lower < 0.0) { lower = 0.0; }
    if (!lvbFinite(upper) || upper < 0.0) { upper = 0.0; }
  }

  return vec4f(lower, upper, f32(leafWork), err);
}

var<workgroup> lvbLower: array<f32, 64>;
var<workgroup> lvbUpper: array<f32, 64>;
var<workgroup> lvbWork: array<u32, 64>;
var<workgroup> lvbErrors: array<u32, 64>;
var<workgroup> lvbMetadataValid: u32;

// One workgroup per base cell; no floating atomic sums or serial 4096-leaf lane.
@compute @workgroup_size(64)
fn boundLiquidVolume(@builtin(workgroup_id) group: vec3u,
  @builtin(local_invocation_id) local: vec3u) {
  let cell = group.x + group.y * 65535u;
  if (lvb.policy.x == 0u) {
    if (local.x == 0u && cell == 0u) {
      if (arrayLength(&lvbStatus) >= 4u) { atomicOr(&lvbStatus[0], 1u); }
      if (arrayLength(&lvbCellBounds) > 0u) { lvbCellBounds[0] = vec4f(0.0, 0.0, 0.0, 1.0); }
    }
    return;
  }
  if (cell >= lvb.policy.x) { return; }
  let lane = local.x;
  // Uniform metadata is checked once per group, before any field node reads.
  if (lane == 0u) { lvbMetadataValid = select(0u, 1u, lvbMetadataOk()); }
  workgroupBarrier();
  let value = lvbBoundCell(cell, lane, lvbMetadataValid == 1u);
  lvbLower[lane] = value.x;
  lvbUpper[lane] = value.y;
  lvbWork[lane] = u32(value.z);
  lvbErrors[lane] = u32(value.w);
  workgroupBarrier();
  for (var stride = 32u; stride > 0u; stride /= 2u) {
    if (lane < stride) {
      lvbLower[lane] = max(0.0, lvbAdd(lvbLower[lane], lvbLower[lane + stride], false));
      lvbUpper[lane] = lvbAdd(lvbUpper[lane], lvbUpper[lane + stride], true);
      lvbWork[lane] += lvbWork[lane + stride];
      lvbErrors[lane] |= lvbErrors[lane + stride];
      if (lvb_bad) { lvbErrors[lane] |= 2u; }
    }
    workgroupBarrier();
  }
  if (lane == 0u) {
    if (arrayLength(&lvbCellBounds) > cell) {
      lvbCellBounds[cell] = vec4f(lvbLower[0], lvbUpper[0], f32(lvbWork[0]), f32(lvbErrors[0]));
    }
    if (arrayLength(&lvbStatus) >= 4u) {
      atomicOr(&lvbStatus[0], lvbErrors[0]);
      if (lvbErrors[0] == 0u) { atomicAdd(&lvbStatus[1], 1u); }
      atomicAdd(&lvbStatus[2], lvbWork[0]);
    }
  }
}
