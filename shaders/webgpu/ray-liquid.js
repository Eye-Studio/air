(function () {
  // Shared liquid-field helpers only. Callers declare liquidField storage and entry points.
  function createRayLiquidWGSL() {
    return `
const LIQUID_HDR_VEC4: u32 = 8u;
const LIQUID_MAX_AXIS: u32 = 1024u;
const LIQUID_MAX_NODES: u32 = 1048576u;
const LIQUID_F32_MAX: f32 = 3.4028234663852886e+38;
const LIQUID_MAX_LOCAL: f32 = 4096.0;
const LIQUID_DIR_EPS: f32 = 1.0e-30;
const LIQUID_POLY_EPS: f32 = 1.0e-20;
const LIQUID_FACE_EPS: f32 = 1.0e-12;
const LIQUID_BISECT_ITERS: u32 = 24u;
const LIQUID_FIELD_REL_TOL: f32 = 1.0e-5;
const LIQUID_FIELD_ABS_TOL: f32 = 1.0e-7;
const LIQUID_SENTINEL_T: f32 = 1.0e30;

struct LiquidFieldHit {
  t: f32,
  normal: vec3f,
  valid: u32,
  exhausted: u32,
  entering: u32,
}

struct LiquidFieldHeader {
  ok: u32,
  disabled: u32,
  nx: u32,
  ny: u32,
  nz: u32,
  iso: f32,
  gridMin: vec3f,
  step: vec3f,
  tol: f32,
}

fn liquidMissHit() -> LiquidFieldHit {
  return LiquidFieldHit(-1.0, vec3f(0.0), 1u, 0u, 0u);
}

fn liquidInvalidHit() -> LiquidFieldHit {
  return LiquidFieldHit(-1.0, vec3f(0.0), 0u, 0u, 0u);
}

fn liquidExhaustedHit() -> LiquidFieldHit {
  return LiquidFieldHit(-1.0, vec3f(0.0), 0u, 1u, 0u);
}

fn liquidFinite3(v: vec3f) -> bool {
  return all(v == v) && all(abs(v) < vec3f(1.0e30));
}

fn liquidFinite(v: f32) -> bool {
  return v == v && abs(v) < 1.0e30;
}

fn liquidNodeCoord(origin: f32, spacing: f32, index: i32) -> f32 {
  // Match the reconstruction lattice: prevent multiply/add contraction.
  let span = clamp(spacing * f32(index), -LIQUID_F32_MAX, LIQUID_F32_MAX);
  return origin + span;
}

fn liquidNodeIndex(x: u32, y: u32, z: u32, nx: u32, ny: u32) -> u32 {
  return LIQUID_HDR_VEC4 + ((z * ny + y) * nx + x);
}

fn liquidFieldTol(iso: f32) -> f32 {
  return max(LIQUID_FIELD_ABS_TOL, LIQUID_FIELD_REL_TOL * abs(iso));
}

fn liquidReadHeader() -> LiquidFieldHeader {
  var out: LiquidFieldHeader;
  out.ok = 0u;
  out.disabled = 0u;
  out.nx = 0u;
  out.ny = 0u;
  out.nz = 0u;
  out.iso = 0.0;
  out.gridMin = vec3f(0.0);
  out.step = vec3f(0.0);
  out.tol = 0.0;
  let len = arrayLength(&liquidField);
  if (len < LIQUID_HDR_VEC4) {
    return out;
  }
  let h0 = liquidField[0];
  let h1 = liquidField[1];
  let h2 = liquidField[2];
  let h3 = liquidField[3];
  if (!liquidFinite(h0.x) || !liquidFinite(h0.y) || !liquidFinite(h0.z) || !liquidFinite(h0.w)
    || !liquidFinite(h1.x) || !liquidFinite(h1.y) || !liquidFinite(h1.z) || !liquidFinite(h1.w)
    || !liquidFinite3(h2.xyz) || !liquidFinite(h2.w)
    || !liquidFinite3(h3.xyz) || !liquidFinite(h3.w)) {
    return out;
  }
  // Version1 is dimensionless density; version2 is signed geometry in meters.
  // Do not silently reinterpret legacy density with a zero/negative iso.
  if ((h0.x != 1.0 && h0.x != 2.0) || (h0.y != 0.0 && h0.y != 1.0)) {
    return out;
  }
  if (h0.y == 0.0) {
    out.disabled = 1u;
    out.ok = 1u;
    return out;
  }
  if (h0.z != floor(h0.z) || h0.w != floor(h0.w) || h1.x != floor(h1.x)) {
    return out;
  }
  let nx = u32(h0.z);
  let ny = u32(h0.w);
  let nz = u32(h1.x);
  if (nx < 2u || ny < 2u || nz < 2u || nx > LIQUID_MAX_AXIS || ny > LIQUID_MAX_AXIS || nz > LIQUID_MAX_AXIS) {
    return out;
  }
  // Bounded axes keep this product <=2^30, without unsigned overflow.
  let nodes = nx * ny * nz;
  if (nodes > LIQUID_MAX_NODES || len < LIQUID_HDR_VEC4 + nodes) {
    return out;
  }
  let iso = h1.y;
  if (!liquidFinite(iso) || (h0.x == 1.0 && !(iso > 0.0))) {
    return out;
  }
  if (h0.x == 2.0 && !(h2.w >= 1.1754943508222875e-38 && h2.w <= 1.0)) {
    return out;
  }
  let step = h3.xyz;
  if (!(all(step > vec3f(0.0))) || !liquidFinite3(step)) {
    return out;
  }
  let gridMin = h2.xyz;
  if (!liquidFinite3(gridMin) || any(abs(gridMin) > vec3f(LIQUID_MAX_LOCAL))) {
    return out;
  }
  let maxCorner = vec3f(
    liquidNodeCoord(gridMin.x, step.x, i32(nx) - 1),
    liquidNodeCoord(gridMin.y, step.y, i32(ny) - 1),
    liquidNodeCoord(gridMin.z, step.z, i32(nz) - 1)
  );
  if (!liquidFinite3(maxCorner) || any(abs(maxCorner) > vec3f(LIQUID_MAX_LOCAL)) || any(maxCorner <= gridMin)) {
    return out;
  }
  // Endpoint extent alone does not exclude an interior collapsed f32 plane.
  let dimensions = vec3u(nx, ny, nz);
  for (var axis = 0u; axis < 3u; axis++) {
    var previous = gridMin[axis];
    for (var index = 1u; index < dimensions[axis]; index++) {
      let coordinate = liquidNodeCoord(gridMin[axis], step[axis], i32(index));
      if (coordinate <= previous) { return out; }
      previous = coordinate;
    }
  }
  out.ok = 1u;
  out.nx = nx;
  out.ny = ny;
  out.nz = nz;
  out.iso = iso;
  out.gridMin = gridMin;
  out.step = step;
  out.tol = liquidFieldTol(iso);
  if (h0.x == 2.0) {
    // Geometry has meter-valued residuals, not the density's absolute floor.
    out.tol = max(1.1754943508222875e-38, 1.0e-5 * max(abs(iso), h2.w));
  }
  return out;
}

fn liquidRayAabb(ro: vec3f, rd: vec3f, bmin: vec3f, bmax: vec3f, tMin: f32, tMax: f32) -> vec2f {
  var t0 = tMin;
  var t1 = tMax;
  for (var axis = 0; axis < 3; axis = axis + 1) {
    let o = select(select(ro.x, ro.y, axis == 1), ro.z, axis == 2);
    let d = select(select(rd.x, rd.y, axis == 1), rd.z, axis == 2);
    let lo = select(select(bmin.x, bmin.y, axis == 1), bmin.z, axis == 2);
    let hi = select(select(bmax.x, bmax.y, axis == 1), bmax.z, axis == 2);
    if (abs(d) < LIQUID_DIR_EPS) {
      if (o < lo || o > hi) {
        return vec2f(1.0, -1.0);
      }
    } else {
      let inv = 1.0 / d;
      var ta = (lo - o) * inv;
      var tb = (hi - o) * inv;
      if (ta > tb) {
        let tmp = ta;
        ta = tb;
        tb = tmp;
      }
      t0 = max(t0, ta);
      t1 = min(t1, tb);
      if (t0 > t1) {
        return vec2f(1.0, -1.0);
      }
    }
  }
  return vec2f(t0, t1);
}

fn liquidCellIndexAt(p: f32, origin: f32, spacing: f32, cells: i32) -> i32 {
  var index = 0;
  loop {
    if (index >= cells - 1) {
      break;
    }
    let next = liquidNodeCoord(origin, spacing, index + 1);
    if (p <= next) {
      break;
    }
    index = index + 1;
  }
  return clamp(index, 0, cells - 1);
}

fn liquidThreeLinear(p0: f32, p1: f32, q0: f32, q1: f32, r0: f32, r1: f32) -> vec4f {
  return vec4f(
    p0 * q0 * r0,
    p0 * q0 * r1 + p0 * q1 * r0 + p1 * q0 * r0,
    p0 * q1 * r1 + p1 * q0 * r1 + p1 * q1 * r0,
    p1 * q1 * r1
  );
}

fn liquidEvalPoly(c: vec4f, t: f32) -> f32 {
  return c.x + t * (c.y + t * (c.z + t * c.w));
}

fn liquidEvalDeriv(c: vec4f, t: f32) -> f32 {
  return c.y + t * (2.0 * c.z + t * 3.0 * c.w);
}

fn liquidQuadraticRoots(a: f32, b: f32, c: f32) -> vec2f {
  if (abs(a) <= LIQUID_POLY_EPS) {
    if (abs(b) <= LIQUID_POLY_EPS) {
      return vec2f(LIQUID_SENTINEL_T, LIQUID_SENTINEL_T);
    }
    let root = -c / b;
    if (!liquidFinite(root)) {
      return vec2f(LIQUID_SENTINEL_T, LIQUID_SENTINEL_T);
    }
    return vec2f(root, LIQUID_SENTINEL_T);
  }
  let disc = b * b - 4.0 * a * c;
  if (!(disc >= 0.0) || !liquidFinite(disc)) {
    return vec2f(LIQUID_SENTINEL_T, LIQUID_SENTINEL_T);
  }
  let s = sqrt(max(disc, 0.0));
  let q = -0.5 * (b + select(-s, s, b >= 0.0));
  var r0 = LIQUID_SENTINEL_T;
  var r1 = LIQUID_SENTINEL_T;
  if (abs(q) > LIQUID_POLY_EPS) {
    r0 = q / a;
    r1 = c / q;
  } else {
    r0 = -b / (2.0 * a);
  }
  if (!liquidFinite(r0)) { r0 = LIQUID_SENTINEL_T; }
  if (!liquidFinite(r1)) { r1 = LIQUID_SENTINEL_T; }
  if (r0 > r1) {
    let tmp = r0;
    r0 = r1;
    r1 = tmp;
  }
  return vec2f(r0, r1);
}

fn liquidBisectRoot(c: vec4f, loIn: f32, hiIn: f32, tol: f32) -> f32 {
  var lo = loIn;
  var hi = hiIn;
  var flo = liquidEvalPoly(c, lo);
  var fhi = liquidEvalPoly(c, hi);
  if (flo == 0.0) { return lo; }
  if (fhi == 0.0) { return hi; }
  if (flo * fhi > 0.0) { return LIQUID_SENTINEL_T; }
  for (var i = 0u; i < LIQUID_BISECT_ITERS; i = i + 1u) {
    let mid = 0.5 * (lo + hi);
    let fmid = liquidEvalPoly(c, mid);
    if (fmid == 0.0) { return mid; }
    if (flo * fmid <= 0.0) {
      hi = mid;
      fhi = fmid;
    } else {
      lo = mid;
      flo = fmid;
    }
  }
  return 0.5 * (lo + hi);
}

fn liquidConsiderRoot(best: ptr<function, f32>, candidate: f32, tLo: f32, tHi: f32) {
  if (candidate < tLo - LIQUID_FACE_EPS || candidate > tHi + LIQUID_FACE_EPS) {
    return;
  }
  let clipped = clamp(candidate, tLo, tHi);
  if (clipped < (*best)) {
    (*best) = clipped;
  }
}

fn liquidSolveCubicSegment(c: vec4f, tLo: f32, tHi: f32, tol: f32) -> f32 {
  if (!(tHi >= tLo)) {
    return LIQUID_SENTINEL_T;
  }
  var best = LIQUID_SENTINEL_T;
  let flo = liquidEvalPoly(c, tLo);
  let fhi = liquidEvalPoly(c, tHi);
  if (flo == 0.0) {
    liquidConsiderRoot(&best, tLo, tLo, tHi);
  }
  if (fhi == 0.0) {
    liquidConsiderRoot(&best, tHi, tLo, tHi);
  }

  // Critical points from the derivative quadratic; split monotone brackets.
  let crit = liquidQuadraticRoots(3.0 * c.w, 2.0 * c.z, c.y);
  var points: array<f32, 4>;
  points[0] = tLo;
  var count = 1;
  if (crit.x < LIQUID_SENTINEL_T * 0.5 && crit.x > tLo && crit.x < tHi) {
    points[count] = crit.x;
    count = count + 1;
  }
  if (crit.y < LIQUID_SENTINEL_T * 0.5 && crit.y > tLo && crit.y < tHi
    && abs(crit.y - crit.x) > LIQUID_FACE_EPS) {
    points[count] = crit.y;
    count = count + 1;
  }
  points[count] = tHi;
  count = count + 1;
  var uncertainBefore = LIQUID_SENTINEL_T;

  for (var i = 0; i < count; i = i + 1) {
    let t = points[i];
    let ft = liquidEvalPoly(c, t);
    let arithmeticBound = 32.0 * 1.1920929e-7 * dot(abs(c), vec4f(1.0, abs(t), t * t, abs(t * t * t)));
    if (i > 0 && i < count - 1 && ft != 0.0 && abs(ft) <= arithmeticBound) {
      // The preceding monotone bracket can contain roots manufactured by rounding
      // around this critical contact; a later root cannot resolve that ambiguity.
      uncertainBefore = min(uncertainBefore, points[i - 1]);
    }
    // A nearby residual alone is not evidence of an interface crossing.
    if (ft == 0.0) {
      liquidConsiderRoot(&best, t, tLo, tHi);
    }
  }

  for (var i = 0; i < count - 1; i = i + 1) {
    let a = points[i];
    let b = points[i + 1];
    if (b <= a) { continue; }
    let fa = liquidEvalPoly(c, a);
    let fb = liquidEvalPoly(c, b);
    if (fa == 0.0) {
      liquidConsiderRoot(&best, a, tLo, tHi);
      continue;
    }
    if (fb == 0.0) {
      liquidConsiderRoot(&best, b, tLo, tHi);
    }
    if (fa * fb < 0.0) {
      let root = liquidBisectRoot(c, a, b, tol);
      liquidConsiderRoot(&best, root, tLo, tHi);
    }
  }

  if (uncertainBefore < LIQUID_SENTINEL_T * 0.5 && uncertainBefore <= best) { return -LIQUID_SENTINEL_T; }
  return best;
}

fn liquidCornerDensities(
  ix: i32, iy: i32, iz: i32,
  nx: u32, ny: u32, nz: u32,
  outVals: ptr<function, array<f32, 8>>
) -> bool {
  for (var z = 0u; z < 2u; z = z + 1u) {
    for (var y = 0u; y < 2u; y = y + 1u) {
      for (var x = 0u; x < 2u; x = x + 1u) {
        let xi = u32(ix) + x;
        let yi = u32(iy) + y;
        let zi = u32(iz) + z;
        if (xi >= nx || yi >= ny || zi >= nz) {
          return false;
        }
        let idx = liquidNodeIndex(xi, yi, zi, nx, ny);
        let density = liquidField[idx].x;
        // The caller validates the header first. Geometry nodes may be negative;
        // legacy density must retain its nonnegative-node validation.
        if (!liquidFinite(density) || (density < 0.0 && liquidField[0].x != 2.0)) {
          return false;
        }
        (*outVals)[z * 4u + y * 2u + x] = density;
      }
    }
  }
  return true;
}

fn liquidCellCubic(
  ro: vec3f, rd: vec3f,
  ix: i32, iy: i32, iz: i32,
  hdr: LiquidFieldHeader,
  dens: array<f32, 8>
) -> vec4f {
  let x0 = liquidNodeCoord(hdr.gridMin.x, hdr.step.x, ix);
  let x1 = liquidNodeCoord(hdr.gridMin.x, hdr.step.x, ix + 1);
  let y0 = liquidNodeCoord(hdr.gridMin.y, hdr.step.y, iy);
  let y1 = liquidNodeCoord(hdr.gridMin.y, hdr.step.y, iy + 1);
  let z0 = liquidNodeCoord(hdr.gridMin.z, hdr.step.z, iz);
  let z1 = liquidNodeCoord(hdr.gridMin.z, hdr.step.z, iz + 1);
  let wx = x1 - x0;
  let wy = y1 - y0;
  let wz = z1 - z0;
  if (!(wx > 0.0 && wy > 0.0 && wz > 0.0)) {
    return vec4f(0.0);
  }
  let au = (ro.x - x0) / wx;
  let bu = rd.x / wx;
  let av = (ro.y - y0) / wy;
  let bv = rd.y / wy;
  let aw = (ro.z - z0) / wz;
  let bw = rd.z / wz;

  // Corner product coefficients of the trilinear scalar along the parametric ray.
  var c = vec4f(0.0);
  for (var z = 0u; z < 2u; z = z + 1u) {
    for (var y = 0u; y < 2u; y = y + 1u) {
      for (var x = 0u; x < 2u; x = x + 1u) {
        let p0 = select(1.0 - au, au, x == 1u);
        let p1 = select(-bu, bu, x == 1u);
        let q0 = select(1.0 - av, av, y == 1u);
        let q1 = select(-bv, bv, y == 1u);
        let r0 = select(1.0 - aw, aw, z == 1u);
        let r1 = select(-bw, bw, z == 1u);
        c = c + (dens[z * 4u + y * 2u + x] - hdr.iso) * liquidThreeLinear(p0, p1, q0, q1, r0, r1);
      }
    }
  }
  return c;
}

fn liquidGeometricGradient(
  p: vec3f,
  ix: i32, iy: i32, iz: i32,
  hdr: LiquidFieldHeader,
  dens: array<f32, 8>
) -> vec3f {
  let x0 = liquidNodeCoord(hdr.gridMin.x, hdr.step.x, ix);
  let x1 = liquidNodeCoord(hdr.gridMin.x, hdr.step.x, ix + 1);
  let y0 = liquidNodeCoord(hdr.gridMin.y, hdr.step.y, iy);
  let y1 = liquidNodeCoord(hdr.gridMin.y, hdr.step.y, iy + 1);
  let z0 = liquidNodeCoord(hdr.gridMin.z, hdr.step.z, iz);
  let z1 = liquidNodeCoord(hdr.gridMin.z, hdr.step.z, iz + 1);
  let wx = x1 - x0;
  let wy = y1 - y0;
  let wz = z1 - z0;
  if (!(wx > 0.0 && wy > 0.0 && wz > 0.0)) {
    return vec3f(0.0);
  }
  let u = clamp((p.x - x0) / wx, 0.0, 1.0);
  let v = clamp((p.y - y0) / wy, 0.0, 1.0);
  let w = clamp((p.z - z0) / wz, 0.0, 1.0);
  var g = vec3f(0.0);
  for (var z = 0u; z < 2u; z = z + 1u) {
    for (var y = 0u; y < 2u; y = y + 1u) {
      for (var x = 0u; x < 2u; x = x + 1u) {
        let density = dens[z * 4u + y * 2u + x];
        let wxu = select(1.0 - u, u, x == 1u);
        let wyv = select(1.0 - v, v, y == 1u);
        let wzw = select(1.0 - w, w, z == 1u);
        let sx = select(-1.0, 1.0, x == 1u);
        let sy = select(-1.0, 1.0, y == 1u);
        let sz = select(-1.0, 1.0, z == 1u);
        g.x = g.x + density * (sx / wx) * wyv * wzw;
        g.y = g.y + density * (sy / wy) * wxu * wzw;
        g.z = g.z + density * (sz / wz) * wxu * wyv;
      }
    }
  }
  return g;
}

fn liquidOutwardNormal(gradient: vec3f) -> vec3f {
  if (!liquidFinite3(gradient)) {
    return vec3f(0.0);
  }
  let len2 = dot(gradient, gradient);
  if (!(len2 > LIQUID_POLY_EPS)) {
    return vec3f(0.0);
  }
  return -gradient * inverseSqrt(len2);
}

fn liquidMakeHit(ro: vec3f, rd: vec3f, t: f32, ix: i32, iy: i32, iz: i32, hdr: LiquidFieldHeader, dens: array<f32, 8>) -> LiquidFieldHit {
  let p = ro + rd * t;
  let outward = liquidOutwardNormal(liquidGeometricGradient(p, ix, iy, iz, hdr, dens));
  if (!liquidFinite3(outward) || dot(outward, outward) < 0.5) { return liquidInvalidHit(); }
  let entering = select(0u, 1u, dot(rd, outward) < 0.0);
  return LiquidFieldHit(t, outward, 1u, 0u, entering);
}

fn liquidAdvanceAxisT(ro: f32, rd: f32, plane: f32) -> f32 {
  if (abs(rd) < LIQUID_DIR_EPS) {
    return LIQUID_SENTINEL_T;
  }
  return (plane - ro) / rd;
}

fn liquidSolveAfterKnownOrigin(c: vec4f) -> f32 {
  // Known boundary provenance supplies the zero constant. Deflate that root,
  // not a distance interval: another positive root in this cell stays eligible.
  if(any(c!=c)||any(abs(c)>=vec4f(1.0e30))){return -LIQUID_SENTINEL_T;}
  if (all(abs(c.yzw) <= vec3f(LIQUID_POLY_EPS))) { return -LIQUID_SENTINEL_T; }
  // For t>0, a nonzero polynomial with coefficients of one sign cannot vanish.
  // A near-double negative root must not invalidate this forward interval.
  if(all(c.yzw>=vec3f(0.0))||all(c.yzw<=vec3f(0.0))){return LIQUID_SENTINEL_T;}
  let scale = max(abs(c.y), max(abs(c.z), abs(c.w)));
  let q = c.yzw / scale;
  // Do not silently reduce degree after normalization or flush product terms.
  if(any((q!=vec3f(0.0)) & (abs(q)<=vec3f(LIQUID_POLY_EPS)))
    || any((c.yzw!=vec3f(0.0)) & (q==vec3f(0.0)))){return -LIQUID_SENTINEL_T;}
  // The quadratic's Bernstein coefficients bound its values on [0,1].
  // Certify only a strict common sign outside normalization/addition error.
  let bernstein = vec3f(q.x, q.x + 0.5*q.y, q.x + q.y + q.z);
  let rangeError = 8.0 * 1.1920929e-7 * dot(abs(q),vec3f(1.0));
  if(all(bernstein>vec3f(rangeError))||all(bernstein<vec3f(-rangeError))){return LIQUID_SENTINEL_T;}
  if (q.z != 0.0) {
    let product = 4.0 * q.z * q.x;
    let square = q.y * q.y;
    if((q.y!=0.0 && abs(square)<1.17549435e-38)
      || (q.x!=0.0 && abs(product)<1.17549435e-38)){return -LIQUID_SENTINEL_T;}
    let disc = square - product;
    // Even a rounded zero is not an independently certified double contact.
    // Ambiguous discriminants must not silently hide two close crossings.
    let bound = 32.0 * 1.1920929e-7 * (square + abs(product));
    if (abs(disc) <= bound) { return -LIQUID_SENTINEL_T; }
  }
  let roots = liquidQuadraticRoots(q.z, q.y, q.x);
  var best = LIQUID_SENTINEL_T;
  if (roots.x > 0.0 && roots.x <= 1.0) { best = roots.x; }
  if (roots.y > 0.0 && roots.y <= 1.0) { best = min(best, roots.y); }
  return best;
}

fn liquidSideOnIso(p: vec3f, direction: vec3f) -> i32 {
  let hdr = liquidReadHeader();
  if (hdr.ok == 0u || hdr.disabled != 0u) { return -1; }
  let cells = vec3i(i32(hdr.nx)-1, i32(hdr.ny)-1, i32(hdr.nz)-1);
  var cell = vec3i(liquidCellIndexAt(p.x, hdr.gridMin.x, hdr.step.x, cells.x),
    liquidCellIndexAt(p.y, hdr.gridMin.y, hdr.step.y, cells.y),
    liquidCellIndexAt(p.z, hdr.gridMin.z, hdr.step.z, cells.z));
  for (var k = 0u; k < 3u; k++) {
    if (direction[k] < 0.0 && p[k] == liquidNodeCoord(hdr.gridMin[k], hdr.step[k], cell[k])) { cell[k] -= 1; }
    if (direction[k] > 0.0 && p[k] == liquidNodeCoord(hdr.gridMin[k], hdr.step[k], cell[k] + 1)) { cell[k] += 1; }
  }
  if (any(cell < vec3i(0)) || any(cell >= cells)) { return 0; }
  var dens: array<f32, 8>;
  if (!liquidCornerDensities(cell.x, cell.y, cell.z, hdr.nx, hdr.ny, hdr.nz, &dens)) { return -1; }
  let c = liquidCellCubic(p, direction * min(hdr.step.x, min(hdr.step.y, hdr.step.z)), cell.x, cell.y, cell.z, hdr, dens);
  let bound = 32.0 * 1.1920929e-7 * dot(abs(c), vec4f(1.0));
  for (var k = 1u; k < 4u; k++) {
    if (c[k] != 0.0) {
      if (abs(c[k]) <= bound) { return -1; }
      return select(0, 1, c[k] > 0.0);
    }
  }
  return -1;
}

fn liquidFieldIntersectAfter(ro: vec3f, rd: vec3f, tMin: f32, tMax: f32, maxCells: u32, knownOrigin: bool) -> LiquidFieldHit {
  if (!liquidFinite3(ro) || !liquidFinite3(rd) || !liquidFinite(tMin) || !liquidFinite(tMax)) {
    return liquidInvalidHit();
  }
  if (!(tMin >= 0.0) || !(tMax > tMin)) {
    return liquidInvalidHit();
  }
  let rdLen2 = dot(rd, rd);
  if (!(rdLen2 > LIQUID_DIR_EPS) || !liquidFinite(rdLen2)) {
    return liquidInvalidHit();
  }

  let hdr = liquidReadHeader();
  if (hdr.ok == 0u) {
    return liquidInvalidHit();
  }
  if (hdr.disabled != 0u) {
    return liquidMissHit();
  }

  if (maxCells < 1u || maxCells > 256u) { return liquidInvalidHit(); }
  let budget = maxCells;
  let cellsX = i32(hdr.nx) - 1;
  let cellsY = i32(hdr.ny) - 1;
  let cellsZ = i32(hdr.nz) - 1;
  let bmin = hdr.gridMin;
  let bmax = vec3f(
    liquidNodeCoord(hdr.gridMin.x, hdr.step.x, cellsX),
    liquidNodeCoord(hdr.gridMin.y, hdr.step.y, cellsY),
    liquidNodeCoord(hdr.gridMin.z, hdr.step.z, cellsZ)
  );
  let clip = liquidRayAabb(ro, rd, bmin, bmax, tMin, tMax);
  if (clip.x > clip.y) {
    return liquidMissHit();
  }

  var tEnter = clip.x;
  let tExit = clip.y;
  // Nudge onto the lattice when the AABB entry sits exactly on a face.
  var p = ro + rd * tEnter;
  p = clamp(p, bmin, bmax);
  var ix = liquidCellIndexAt(p.x, hdr.gridMin.x, hdr.step.x, cellsX);
  var iy = liquidCellIndexAt(p.y, hdr.gridMin.y, hdr.step.y, cellsY);
  var iz = liquidCellIndexAt(p.z, hdr.gridMin.z, hdr.step.z, cellsZ);

  let stepX = select(select(-1, 1, rd.x > 0.0), 0, abs(rd.x) < LIQUID_DIR_EPS);
  let stepY = select(select(-1, 1, rd.y > 0.0), 0, abs(rd.y) < LIQUID_DIR_EPS);
  let stepZ = select(select(-1, 1, rd.z > 0.0), 0, abs(rd.z) < LIQUID_DIR_EPS);

  var tMaxX = LIQUID_SENTINEL_T;
  var tMaxY = LIQUID_SENTINEL_T;
  var tMaxZ = LIQUID_SENTINEL_T;
  if (stepX > 0) {
    tMaxX = liquidAdvanceAxisT(ro.x, rd.x, liquidNodeCoord(hdr.gridMin.x, hdr.step.x, ix + 1));
  } else if (stepX < 0) {
    tMaxX = liquidAdvanceAxisT(ro.x, rd.x, liquidNodeCoord(hdr.gridMin.x, hdr.step.x, ix));
  }
  if (stepY > 0) {
    tMaxY = liquidAdvanceAxisT(ro.y, rd.y, liquidNodeCoord(hdr.gridMin.y, hdr.step.y, iy + 1));
  } else if (stepY < 0) {
    tMaxY = liquidAdvanceAxisT(ro.y, rd.y, liquidNodeCoord(hdr.gridMin.y, hdr.step.y, iy));
  }
  if (stepZ > 0) {
    tMaxZ = liquidAdvanceAxisT(ro.z, rd.z, liquidNodeCoord(hdr.gridMin.z, hdr.step.z, iz + 1));
  } else if (stepZ < 0) {
    tMaxZ = liquidAdvanceAxisT(ro.z, rd.z, liquidNodeCoord(hdr.gridMin.z, hdr.step.z, iz));
  }

  // Check the inclusive starting boundary before advancing an outgoing face.
  var initialDens: array<f32, 8>;
  if (!liquidCornerDensities(ix, iy, iz, hdr.nx, hdr.ny, hdr.nz, &initialDens)) { return liquidInvalidHit(); }
  let initialPoly = liquidCellCubic(ro + rd * tEnter, vec3f(0.0), ix, iy, iz, hdr, initialDens);
  if (initialPoly.x == 0.0 && !(knownOrigin && tEnter == 0.0)) { return liquidMakeHit(ro, rd, tEnter, ix, iy, iz, hdr, initialDens); }
  if (stepX != 0 && abs(tMaxX - tEnter) <= LIQUID_FACE_EPS) {
    ix = ix + stepX;
    if (stepX > 0) {
      tMaxX = liquidAdvanceAxisT(ro.x, rd.x, liquidNodeCoord(hdr.gridMin.x, hdr.step.x, ix + 1));
    } else {
      tMaxX = liquidAdvanceAxisT(ro.x, rd.x, liquidNodeCoord(hdr.gridMin.x, hdr.step.x, ix));
    }
  }
  if (stepY != 0 && abs(tMaxY - tEnter) <= LIQUID_FACE_EPS) {
    iy = iy + stepY;
    if (stepY > 0) {
      tMaxY = liquidAdvanceAxisT(ro.y, rd.y, liquidNodeCoord(hdr.gridMin.y, hdr.step.y, iy + 1));
    } else {
      tMaxY = liquidAdvanceAxisT(ro.y, rd.y, liquidNodeCoord(hdr.gridMin.y, hdr.step.y, iy));
    }
  }
  if (stepZ != 0 && abs(tMaxZ - tEnter) <= LIQUID_FACE_EPS) {
    iz = iz + stepZ;
    if (stepZ > 0) {
      tMaxZ = liquidAdvanceAxisT(ro.z, rd.z, liquidNodeCoord(hdr.gridMin.z, hdr.step.z, iz + 1));
    } else {
      tMaxZ = liquidAdvanceAxisT(ro.z, rd.z, liquidNodeCoord(hdr.gridMin.z, hdr.step.z, iz));
    }
  }
  if (ix < 0 || iy < 0 || iz < 0 || ix >= cellsX || iy >= cellsY || iz >= cellsZ) {
    return liquidMissHit();
  }

  var visited = 0u;
  var prevT = tEnter - 1.0;
  for (var guard = 0u; guard < 256u; guard = guard + 1u) {
    if (visited >= budget) {
      return liquidExhaustedHit();
    }
    visited = visited + 1u;

    var dens: array<f32, 8>;
    if (!liquidCornerDensities(ix, iy, iz, hdr.nx, hdr.ny, hdr.nz, &dens)) {
      return liquidInvalidHit();
    }

    let tCellExit = min(tExit, min(tMaxX, min(tMaxY, tMaxZ)));
    let tLo = max(tEnter, tMin);
    let tHi = min(tCellExit, tMax);
    if (tHi >= tLo) {
      // Solve in segment-local [0,1], never in large absolute ray parameters.
      let span = tHi - tLo;
      let poly = liquidCellCubic(ro + rd * tLo, rd * span, ix, iy, iz, hdr, dens);
      var root = LIQUID_SENTINEL_T;
      if (knownOrigin && tLo == 0.0 && span > 0.0) {
        root = liquidSolveAfterKnownOrigin(poly);
      } else {
        root = liquidSolveCubicSegment(poly, 0.0, 1.0, hdr.tol);
      }
      if (root < 0.0) { return liquidInvalidHit(); }
      if (root < LIQUID_SENTINEL_T * 0.5) {
        return liquidMakeHit(ro, rd, tLo + root * span, ix, iy, iz, hdr, dens);
      }
    }

    if (tCellExit >= tExit - LIQUID_FACE_EPS) {
      return liquidMissHit();
    }

    // Simultaneous face crossings advance every matching axis.
    let crossX = stepX != 0 && tMaxX <= tMaxY + LIQUID_FACE_EPS && tMaxX <= tMaxZ + LIQUID_FACE_EPS;
    let crossY = stepY != 0 && tMaxY <= tMaxX + LIQUID_FACE_EPS && tMaxY <= tMaxZ + LIQUID_FACE_EPS;
    let crossZ = stepZ != 0 && tMaxZ <= tMaxX + LIQUID_FACE_EPS && tMaxZ <= tMaxY + LIQUID_FACE_EPS;
    if (!crossX && !crossY && !crossZ) {
      break;
    }
    if (crossX) {
      ix = ix + stepX;
      if (stepX > 0) {
        tMaxX = liquidAdvanceAxisT(ro.x, rd.x, liquidNodeCoord(hdr.gridMin.x, hdr.step.x, ix + 1));
      } else {
        tMaxX = liquidAdvanceAxisT(ro.x, rd.x, liquidNodeCoord(hdr.gridMin.x, hdr.step.x, ix));
      }
    }
    if (crossY) {
      iy = iy + stepY;
      if (stepY > 0) {
        tMaxY = liquidAdvanceAxisT(ro.y, rd.y, liquidNodeCoord(hdr.gridMin.y, hdr.step.y, iy + 1));
      } else {
        tMaxY = liquidAdvanceAxisT(ro.y, rd.y, liquidNodeCoord(hdr.gridMin.y, hdr.step.y, iy));
      }
    }
    if (crossZ) {
      iz = iz + stepZ;
      if (stepZ > 0) {
        tMaxZ = liquidAdvanceAxisT(ro.z, rd.z, liquidNodeCoord(hdr.gridMin.z, hdr.step.z, iz + 1));
      } else {
        tMaxZ = liquidAdvanceAxisT(ro.z, rd.z, liquidNodeCoord(hdr.gridMin.z, hdr.step.z, iz));
      }
    }

    var nextT = tCellExit;
    // Prevent stagnation on exact multi-face contacts or tiny float stalls.
    if (!(nextT > prevT + LIQUID_FACE_EPS)) {
      nextT = prevT + LIQUID_FACE_EPS;
    }
    prevT = tEnter;
    tEnter = nextT;
    if (ix < 0 || iy < 0 || iz < 0 || ix >= cellsX || iy >= cellsY || iz >= cellsZ) {
      break;
    }
  }

  if (visited >= budget) {
    return liquidExhaustedHit();
  }
  return liquidMissHit();
}

fn liquidFieldIntersect(ro: vec3f, rd: vec3f, tMin: f32, tMax: f32, maxCells: u32) -> LiquidFieldHit {
  return liquidFieldIntersectAfter(ro, rd, tMin, tMax, maxCells, false);
}
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(
    window.EngineShaderChunks.webgpuRay || {},
    { createRayLiquidWGSL }
  );
})();
