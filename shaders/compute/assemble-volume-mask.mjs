import { leafABI } from './assemble-volume-leaves.mjs';

function maskKernel() {
  return `
fn lvmCoordRange(origin: f32, step: f32, index: u32) -> vec2f {
  return vec2f(lvbAdd(origin, lvbMul(step, f32(index), false), false),
    lvbAdd(origin, lvbMul(step, f32(index), true), true));
}

fn lvmDyadic01(t: f32) -> bool {
  if (!lvbFinite(t) || !lvbIsNormalOrZero(t) || !(t >= 0.0) || !(t <= 1.0)) { return false; }
  if (t == 0.0 || t == 1.0) { return true; }
  let w0 = 1.0 - t;
  return w0 + t == 1.0 && w0 > 0.0 && w0 < 1.0;
}

fn lvmAdd4(v: vec4f, s: f32, up: bool) -> vec4f {
  return vec4f(lvbAdd(v.x, s, up), lvbAdd(v.y, s, up), lvbAdd(v.z, s, up), lvbAdd(v.w, s, up));
}

fn lvmMul4(v: vec4f, s: f32, up: bool) -> vec4f {
  return vec4f(lvbMul(v.x, s, up), lvbMul(v.y, s, up), lvbMul(v.z, s, up), lvbMul(v.w, s, up));
}

fn lvmLerpEnds(aLo: f32, aHi: f32, bLo: f32, bHi: f32, t: f32, up: bool) -> f32 {
  return ltcLerp(select(aLo, aHi, up), select(bLo, bHi, up), t, up);
}

fn lvmPlanePacked(row: vec4f, xLo: vec4f, xHi: vec4f, yLo: vec4f, yHi: vec4f, zLo: vec4f, zHi: vec4f, up: bool) -> vec4f {
  var out = vec4f(0.0);
  for (var i = 0u; i < 4u; i++) {
    let lo = vec3f(xLo[i], yLo[i], zLo[i]);
    let hi = vec3f(xHi[i], yHi[i], zHi[i]);
    var acc = row.w;
    for (var axis = 0u; axis < 3u; axis++) {
      let c = row[axis];
      let useHi = select(c < 0.0, c >= 0.0, up);
      acc = lvbAdd(acc, lvbMul(c, select(lo[axis], hi[axis], useHi), up), up);
    }
    if (!lvbFinite(acc) || !lvbIsNormalOrZero(acc)) { lvbMarkBad(); }
    out[i] = acc;
  }
  return out;
}

fn lvmCubeFraction(p0: vec4f, p1: vec4f, up: bool) -> f32 {
  var sum = 0.0;
  for (var tetra = 0u; tetra < 6u; tetra++) {
    let ids = LTC_TETRA[tetra];
    let raw = vec4f(ltcPacked(p0, p1, ids.x), ltcPacked(p0, p1, ids.y),
      ltcPacked(p0, p1, ids.z), ltcPacked(p0, p1, ids.w));
    sum = lvbAdd(sum, ltcAffineFraction(raw, up), up);
  }
  return clamp(ltvQuotient(sum, 6.0, up), 0.0, 1.0);
}

fn lvmFrechet(g: vec2f, f: vec2f) -> vec2f {
  let lower = max(0.0, lvbAdd(lvbAdd(g.x, f.x, false), -1.0, false));
  let upper = min(g.y, f.y);
  return vec2f(lower, upper);
}

fn lvmMin8(a: vec4f, b: vec4f) -> f32 {
  let c = min(a, b);
  return min(min(c.x, c.y), min(c.z, c.w));
}

fn lvmMax8(a: vec4f, b: vec4f) -> f32 {
  let c = max(a, b);
  return max(max(c.x, c.y), max(c.z, c.w));
}

// q=inner^2-localX^2-localZ^2 is concave. Its vertex affine interpolant
// is a lower bound; the sum of coordinate variances bounds the upper remainder.
struct LvmCylinderCorners {
  lo0: vec4f,
  lo1: vec4f,
  hi0: vec4f,
  hi1: vec4f,
  outsideLo0: vec4f,
  outsideLo1: vec4f,
  outsideHi0: vec4f,
  outsideHi1: vec4f,
}
fn lvmCylinderCorners(xLo: vec4f, xHi: vec4f, yLo: vec4f, yHi: vec4f,
    zLo: vec4f, zHi: vec4f, xLo1: vec4f, xHi1: vec4f,
    yLo1: vec4f, yHi1: vec4f, zLo1: vec4f, zHi1: vec4f) -> LvmCylinderCorners {
  var qLo0 = vec4f(0.0); var qHi0 = vec4f(0.0);
  var qLo1 = vec4f(0.0); var qHi1 = vec4f(0.0);
  var outsideLo0 = vec4f(0.0); var outsideHi0 = vec4f(0.0);
  var outsideLo1 = vec4f(0.0); var outsideHi1 = vec4f(0.0);
  let innerLo = lvbMul(lvb.dims.x, lvb.dims.x, false);
  let innerHi = lvbMul(lvb.dims.x, lvb.dims.x, true);
  let outerLo = lvbMul(lvb.dims.y, lvb.dims.y, false);
  let outerHi = lvbMul(lvb.dims.y, lvb.dims.y, true);
  for (var vertex = 0u; vertex < 8u; vertex++) {
    let i = vertex & 3u;
    let lo = vec3f(select(xLo[i], xLo1[i], vertex >= 4u),
      select(yLo[i], yLo1[i], vertex >= 4u), select(zLo[i], zLo1[i], vertex >= 4u));
    let hi = vec3f(select(xHi[i], xHi1[i], vertex >= 4u),
      select(yHi[i], yHi1[i], vertex >= 4u), select(zHi[i], zHi1[i], vertex >= 4u));
    var localLo = vec3f(0.0); var localHi = vec3f(0.0);
    for (var rowIndex = 0u; rowIndex < 3u; rowIndex++) {
      let row = lvb.rows[rowIndex];
      var low = row.w; var high = row.w;
      for (var axis = 0u; axis < 3u; axis++) {
        let c = row[axis];
        low = lvbAdd(low, lvbMul(c, select(lo[axis], hi[axis], c < 0.0), false), false);
        high = lvbAdd(high, lvbMul(c, select(lo[axis], hi[axis], c >= 0.0), true), true);
      }
      localLo[rowIndex] = low; localHi[rowIndex] = high;
    }
    let sx = lvbSquareInterval(vec2f(localLo.x, localHi.x));
    let sz = lvbSquareInterval(vec2f(localLo.z, localHi.z));
    let qLo = lvbAdd(lvbAdd(innerLo, -sx.y, false), -sz.y, false);
    let qHi = lvbAdd(lvbAdd(innerHi, -sx.x, true), -sz.x, true);
    let oLo = lvbAdd(lvbAdd(sx.x, sz.x, false), -outerHi, false);
    let oHi = lvbAdd(lvbAdd(sx.y, sz.y, true), -outerLo, true);
    if (vertex < 4u) {
      qLo0[i] = qLo; qHi0[i] = qHi; outsideLo0[i] = oLo; outsideHi0[i] = oHi;
    } else {
      qLo1[i] = qLo; qHi1[i] = qHi; outsideLo1[i] = oLo; outsideHi1[i] = oHi;
    }
  }
  let spans = vec3f(lvbAdd(lvmMax8(xHi, xHi1), -lvmMin8(xLo, xLo1), true),
    lvbAdd(lvmMax8(yHi, yHi1), -lvmMin8(yLo, yLo1), true),
    lvbAdd(lvmMax8(zHi, zHi1), -lvmMin8(zLo, zLo1), true));
  var remainder = 0.0;
  for (var r = 0u; r < 2u; r++) {
    let row = abs(lvb.rows[r * 2u].xyz);
    var span = 0.0;
    for (var axis = 0u; axis < 3u; axis++) {
      span = lvbAdd(span, lvbMul(row[axis], spans[axis], true), true);
    }
    remainder = lvbAdd(remainder, lvbMul(span, span, true), true);
  }
  remainder = lvbMul(remainder, 0.25, true);
  return LvmCylinderCorners(qLo0, qLo1,
    lvmAdd4(qHi0, remainder, true), lvmAdd4(qHi1, remainder, true),
    lvmAdd4(outsideLo0, -remainder, false), lvmAdd4(outsideLo1, -remainder, false),
    outsideHi0, outsideHi1);
}

fn lvmGlassFloor(bits: u32, t0: vec3f, t1: vec3f, parent: u32) -> vec2f {
  let nx = lvb.grid.x;
  let ny = lvb.grid.y;
  let cx = parent % (nx - 1u);
  let cy = (parent / (nx - 1u)) % (ny - 1u);
  let cz = parent / ((nx - 1u) * (ny - 1u));
  let h2 = lvbField[2];
  let h3 = lvbField[3];
  let x0 = lvmCoordRange(h2.x, h3.x, cx);
  let x1 = lvmCoordRange(h2.x, h3.x, cx + 1u);
  let y0 = lvmCoordRange(h2.y, h3.y, cy);
  let y1 = lvmCoordRange(h2.y, h3.y, cy + 1u);
  let z0 = lvmCoordRange(h2.z, h3.z, cz);
  let z1 = lvmCoordRange(h2.z, h3.z, cz + 1u);
  var xLo = vec4f(0.0); var xHi = vec4f(0.0);
  var yLo = vec4f(0.0); var yHi = vec4f(0.0);
  var zLo = vec4f(0.0); var zHi = vec4f(0.0);
  var xLo1 = vec4f(0.0); var xHi1 = vec4f(0.0);
  var yLo1 = vec4f(0.0); var yHi1 = vec4f(0.0);
  var zLo1 = vec4f(0.0); var zHi1 = vec4f(0.0);
  for (var vertex = 0u; vertex < 8u; vertex++) {
    let t = vec3f(select(t0.x, t1.x, (vertex & 1u) != 0u),
      select(t0.y, t1.y, (vertex & 2u) != 0u),
      select(t0.z, t1.z, (vertex & 4u) != 0u));
    let xl = lvmLerpEnds(x0.x, x0.y, x1.x, x1.y, t.x, false);
    let xh = lvmLerpEnds(x0.x, x0.y, x1.x, x1.y, t.x, true);
    let yl = lvmLerpEnds(y0.x, y0.y, y1.x, y1.y, t.y, false);
    let yh = lvmLerpEnds(y0.x, y0.y, y1.x, y1.y, t.y, true);
    let zl = lvmLerpEnds(z0.x, z0.y, z1.x, z1.y, t.z, false);
    let zh = lvmLerpEnds(z0.x, z0.y, z1.x, z1.y, t.z, true);
    if (vertex < 4u) {
      xLo[vertex] = xl; xHi[vertex] = xh;
      yLo[vertex] = yl; yHi[vertex] = yh;
      zLo[vertex] = zl; zHi[vertex] = zh;
    } else {
      let i = vertex - 4u;
      xLo1[i] = xl; xHi1[i] = xh;
      yLo1[i] = yl; yHi1[i] = yh;
      zLo1[i] = zl; zHi1[i] = zh;
    }
  }
  let glassBits = bits & 3u;
  var cylinder: LvmCylinderCorners;
  if (glassBits == 0u) {
    cylinder = lvmCylinderCorners(xLo, xHi, yLo, yHi, zLo, zHi,
      xLo1, xHi1, yLo1, yHi1, zLo1, zHi1);
  }
  var glass = select(vec2f(0.0), vec2f(1.0), glassBits == 1u);
  var floorF = select(vec2f(0.0), vec2f(1.0), (bits & 4u) != 0u);
  var parts: array<vec2f, 5>;
  // One fraction call site for all mask components and both directed endpoints.
  // Keep direction/component runtime-controlled to avoid cloning the expensive
  // tetra rational graph eight times during driver compilation.
  for (var component = 0u; component < 6u; component++) {
    let floorComponent = component == 5u;
    let cylinderComponent = component == 2u || component == 3u;
    if (floorComponent && (bits & 4u) != 0u) { continue; }
    if (!floorComponent && (glassBits == 1u || (glassBits == 2u && component >= 2u))) { continue; }
    for (var direction = 0u; direction < 2u; direction++) {
      let up = direction != 0u;
      var p0: vec4f; var p1: vec4f;
      if (cylinderComponent) {
        if (component == 2u) {
          p0 = select(cylinder.outsideLo0, cylinder.outsideHi0, up);
          p1 = select(cylinder.outsideLo1, cylinder.outsideHi1, up);
        } else {
          p0 = select(cylinder.lo0, cylinder.hi0, up);
          p1 = select(cylinder.lo1, cylinder.hi1, up);
        }
      } else {
        let below = !floorComponent && component == 0u;
        let row = select(lvb.rows[1], vec4f(0.0, 1.0, 0.0, -lvb.metric.y), floorComponent);
        let planeUp = select(up, !up, below);
        p0 = lvmPlanePacked(row, xLo, xHi, yLo, yHi, zLo, zHi, planeUp);
        p1 = lvmPlanePacked(row, xLo1, xHi1, yLo1, yHi1, zLo1, zHi1, planeUp);
        if (below) {
          p0 = lvmMul4(p0, -1.0, up); p1 = lvmMul4(p1, -1.0, up);
        } else if (!floorComponent) {
          let offset = select(lvb.dims.z, lvb.dims.w, component == 4u || glassBits == 2u);
          p0 = lvmAdd4(p0, -offset, up); p1 = lvmAdd4(p1, -offset, up);
        }
      }
      let fraction = lvmCubeFraction(p0, p1, up);
      if (floorComponent) { floorF[direction] = fraction; }
      else { parts[component][direction] = fraction; }
    }
  }
  if (glassBits != 1u) {
    let vertical = vec2f(clamp(lvbAdd(parts[0].x, parts[1].x, false), 0.0, 1.0),
      clamp(lvbAdd(parts[0].y, parts[1].y, true), 0.0, 1.0));
    glass = vertical;
    if (glassBits == 0u) {
      let interior = lvmFrechet(parts[3], parts[4]);
      // Outer and inner radial regions are disjoint. Below-base is disjoint
      // from above-bottom. The remaining unions can overlap; never sum all lows.
      let radialLo = max(0.0, lvbAdd(parts[2].x, interior.x, false));
      let belowInteriorLo = max(0.0, lvbAdd(parts[0].x, interior.x, false));
      glass.x = clamp(max(vertical.x, max(radialLo, belowInteriorLo)), 0.0, 1.0);
      glass.y = clamp(lvbAdd(lvbAdd(vertical.y, parts[2].y, true), interior.y, true), 0.0, 1.0);
    }
  }
  return lvmFrechet(glass, floorF);
}

@compute @workgroup_size(64)
fn boundLiquidMasks(@builtin(global_invocation_id) invocation: vec3u) {
  let slot = invocation.x;
  let sourceError = atomicLoad(&lvbStatus[0]);
  if (sourceError != 0u) { atomicOr(&lvlQueue.flags, sourceError); return; }
  let count = atomicLoad(&lvlQueue.count);
  let capacity = arrayLength(&lvlQueue.records);
  if (slot >= min(count, capacity) || slot >= arrayLength(&lvlBounds)) { return; }
  if (atomicLoad(&lvlQueue.flags) != 0u) { return; }
  lvb_bad = false;
  if (arrayLength(&lvbField) < 8u || lvb.grid.x < 2u || lvb.grid.y < 2u || lvb.grid.z < 2u) {
    atomicOr(&lvlQueue.flags, 2u); return;
  }
  let leaf = lvlQueue.records[slot];
  let bits = leaf.info.z;
  let glassBits = bits & 3u;
  if (leaf.info.x >= lvb.policy.x || leaf.info.w != 0u || (bits & ~7u) != 0u || glassBits == 3u ||
      any(leaf.reserved != vec4u(0u)) ||
      !lvmDyadic01(leaf.t0.x) || !lvmDyadic01(leaf.t0.y) || !lvmDyadic01(leaf.t0.z) ||
      !lvmDyadic01(leaf.t1.x) || !lvmDyadic01(leaf.t1.y) || !lvmDyadic01(leaf.t1.z) ||
      any(leaf.t1.xyz <= leaf.t0.xyz) || !lvbIsNormalOrZero(leaf.t0.w) || !lvbIsNormalOrZero(leaf.t1.w) ||
      !lvbFinite(leaf.t0.w) || !lvbFinite(leaf.t1.w) || leaf.t0.w < 0.0 || !(leaf.t1.w >= leaf.t0.w)) {
    atomicOr(&lvlQueue.flags, 2u); return;
  }
  let mask = lvmGlassFloor(bits, leaf.t0.xyz, leaf.t1.xyz, leaf.info.x);
  if (lvb_bad || !lvbFinite(mask.x) || !lvbFinite(mask.y) || !lvbIsNormalOrZero(mask.x) ||
      !lvbIsNormalOrZero(mask.y) || mask.x < 0.0 || mask.y > 1.0 || mask.y < mask.x) {
    atomicOr(&lvlQueue.flags, 2u); return;
  }
  lvlQueue.records[slot].reserved = vec4u(bitcast<u32>(mask.x), bitcast<u32>(mask.y), 1u, 0u);
}
`;
}

export function assembleVolumeMask(bounds, tetra, cell) {
  const original = bounds.replaceAll('\r\n', '\n');
  const point = original.indexOf('fn lvbIsPow2_1_32');
  const squareStart = original.indexOf('fn lvbSquareInterval(');
  const squareEnd = original.indexOf('\n}\n', squareStart);
  if (point < 0 || squareStart < 0 || squareEnd < squareStart ||
      !tetra.includes('fn ltvPositiveFraction') || !cell.includes('fn ltcAffineFraction') ||
      !cell.includes('LTC_TETRA') || !cell.includes('fn ltcFraction')) {
    throw new Error('volume-mask assembly contract');
  }
  // Reuse the authoritative directed square helper without pulling the
  // expensive classification/traversal call graph into the mask pipeline.
  const helpers = original.slice(0, point) + original.slice(squareStart, squareEnd + 3) + leafABI;
  const mask = helpers + tetra + cell + maskKernel();
  return mask;
}
