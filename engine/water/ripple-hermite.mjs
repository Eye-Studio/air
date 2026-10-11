// Binding-free field contract: corners 00,10,01,11, jets [h,hx,hz,hxz].
// Height and spacing are meters; derivatives are with respect to local meters.
function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError(`${name} must be finite`);
  return value;
}

function spacingPair(spacingM) {
  const pair = typeof spacingM === 'number' ? [spacingM, spacingM] : spacingM;
  if (!pair || pair.length !== 2) throw new RangeError('spacingM must be positive scalar or [x,z]');
  for (const s of pair) if (!(finite(s, 'spacingM') > 0)) throw new RangeError('spacingM must be positive');
  return pair;
}

function validateJets(jets) {
  if (!jets || jets.length !== 4) throw new RangeError('four corner jets required');
  for (const jet of jets) {
    if (!jet || jet.length !== 4) throw new RangeError('jet must be [h,hx,hz,hxz]');
    for (const n of jet) finite(n, 'jet');
  }
}

function basis(t) {
  return [2*t*t*t - 3*t*t + 1, t*t*t - 2*t*t + t,
    -2*t*t*t + 3*t*t, t*t*t - t*t];
}

function derivative(t) {
  return [6*t*t - 6*t, 3*t*t - 4*t + 1, -6*t*t + 6*t, 3*t*t - 2*t];
}

function secondDerivative(t) { return [12*t - 6, 6*t - 4, -12*t + 6, 6*t - 2]; }

function evaluate(jets, sx, sz, bx, bz) {
  let result = 0;
  for (let z = 0; z < 2; z++) for (let x = 0; x < 2; x++) {
    const j = jets[x + 2*z], i = 2*x, k = 2*z;
    result += j[0]*bx[i]*bz[k] + (j[1]*sx)*bx[i+1]*bz[k]
      + (j[2]*sz)*bx[i]*bz[k+1] + ((j[3]*sx)*sz)*bx[i+1]*bz[k+1];
  }
  return result;
}

/** Exact bicubic polynomial and its derivatives, no independent normal field.
 * UV must be in [0,1]. Hessian order is [xx,xz,zz], in inverse meters.
 */
export function sampleRippleHermiteCell(jets, spacingM, uv) {
  validateJets(jets);
  const [sx, sz] = spacingPair(spacingM);
  if (!uv || uv.length !== 2 || uv.some(t => !(finite(t, 'uv') >= 0 && t <= 1))) {
    throw new RangeError('uv must be [u,v] in [0,1]');
  }
  const bx = basis(uv[0]), bz = basis(uv[1]);
  const dx = derivative(uv[0]), dz = derivative(uv[1]);
  const result = {
    height: evaluate(jets, sx, sz, bx, bz),
    dx: evaluate(jets, sx, sz, dx, bz) / sx,
    dz: evaluate(jets, sx, sz, bx, dz) / sz,
    hessian: [evaluate(jets, sx, sz, secondDerivative(uv[0]), bz) / sx / sx,
      evaluate(jets, sx, sz, dx, dz) / sx / sz,
      evaluate(jets, sx, sz, bx, secondDerivative(uv[1])) / sz / sz],
  };
  for (const n of [result.height, result.dx, result.dz, ...result.hessian]) finite(n, 'sample result');
  return result;
}

function edgeRamp(distance, fadeWidthM) {
  if (distance <= 0) return [0, 0];
  if (distance >= fadeWidthM) return [1, 0];
  const t = distance / fadeWidthM;
  return [t*t*t*(10 + t*(-15 + 6*t)), 30*t*t*(1-t)*(1-t) / fadeWidthM];
}

/** Product of four quintic edge ramps. Overlapping fades remain C2, including
 * at the patch center (unlike a nearest-edge min when fades overlap).
 * Patch extent [x,z] and position [x,z] are local meters from the minimum corner.
 */
export function ripplePatchTaper(positionM, extentM, fadeWidthM) {
  if (!(finite(fadeWidthM, 'fadeWidthM') > 0)) throw new RangeError('fadeWidthM must be positive');
  const [ex, ez] = spacingPair(extentM);
  if (!positionM || positionM.length !== 2) throw new RangeError('positionM must be [x,z]');
  const [x, z] = positionM.map(n => finite(n, 'positionM'));
  if (x <= 0 || z <= 0 || x >= ex || z >= ez) return { weight: 0, dx: 0, dz: 0 };
  const [l, dl] = edgeRamp(x, fadeWidthM), [r, dr] = edgeRamp(ex-x, fadeWidthM);
  const [b, db] = edgeRamp(z, fadeWidthM), [t, dt] = edgeRamp(ez-z, fadeWidthM);
  return { weight: (l*r)*(b*t), dx: (dl*r-l*dr)*(b*t), dz: (l*r)*(db*t-b*dt) };
}

export function taperRippleSample(sample, taper) {
  return { height: sample.height*taper.weight,
    dx: sample.dx*taper.weight + sample.height*taper.dx,
    dz: sample.dz*taper.weight + sample.height*taper.dz };
}

// Tensor Hermite -> Bernstein. Each control uses exactly one corner jet.
function controls(jets, sx, sz, absolute = false) {
  const d = [0, 1/3, -1/3, 0];
  return Array.from({ length: 4 }, (_, z) => Array.from({ length: 4 }, (_, x) => {
    const j = jets[(x < 2 ? 0 : 1) + (z < 2 ? 0 : 2)];
    const a = d[x]*sx, b = d[z]*sz;
    return j[0] + j[1]*(absolute ? Math.abs(a) : a)
      + j[2]*(absolute ? Math.abs(b) : b) + j[3]*(absolute ? Math.abs(a*b) : a*b);
  }));
}

function differences(grid, axis, spacing, absolute = false) {
  const nz = grid.length, nx = grid[0].length;
  const degree = axis === 0 ? nx-1 : nz-1;
  return Array.from({ length: nz - (axis === 1 ? 1 : 0) }, (_, z) =>
    Array.from({ length: nx - (axis === 0 ? 1 : 0) }, (_, x) => {
      const a = grid[z][x], b = grid[z + (axis === 1 ? 1 : 0)][x + (axis === 0 ? 1 : 0)];
      return (absolute ? b+a : b-a)*degree / spacing;
    }));
}

function derivativeGrids(grid, sx, sz, absolute = false) {
  const x = differences(grid, 0, sx, absolute), z = differences(grid, 1, sz, absolute);
  return [grid, x, z, differences(x, 0, sx, absolute),
    differences(x, 1, sz, absolute), differences(z, 1, sz, absolute)];
}

/** Phase-invariant bounds for the SAMPLED bicubic spectral field, not the sine
 * between nodes. qx/qz are rad/m; amplitude is meters. Arbitrary cell offsets
 * and times are absorbed into phase. Each band gets its own worst phase.
 * nodeErrorBounds: absolute errors [h,hx,hz,hxz], shared by all nodes, or four
 * such arrays in corner order; errors describe the aggregate stored field.
 * Host f64 padding is not a certified GPU arithmetic/libm error enclosure.
 */
export function rippleHermiteSpectralBounds(coefficients, spacingM, { nodeErrorBounds = [0,0,0,0] } = {}) {
  const [sx, sz] = spacingPair(spacingM);
  if (sx !== sz) throw new RangeError('spectral bounds require a square cell');
  if (!Array.isArray(coefficients)) throw new RangeError('coefficients must be an array');
  const errors = typeof nodeErrorBounds?.[0] === 'number'
    ? Array.from({ length: 4 }, () => nodeErrorBounds) : nodeErrorBounds;
  validateJets(errors);
  if (errors.some(j => j.some(n => n < 0))) throw new RangeError('node errors must be nonnegative');
  const totals = [0,0,0,0,0,0];
  for (const band of coefficients) {
    const { qx, qz, amplitude: a } = band;
    for (const n of [qx,qz,a]) finite(n, 'coefficient');
    const sine = [], cosine = [];
    for (let z = 0; z < 2; z++) for (let x = 0; x < 2; x++) {
      const phase = (qx*x)*sx + (qz*z)*sz;
      finite(phase, 'cell phase');
      const s = Math.sin(phase), c = Math.cos(phase);
      sine.push([a*s, a*qx*c, a*qz*c, -a*qx*qz*s]);
      cosine.push([a*c, -a*qx*s, -a*qz*s, -a*qx*qz*c]);
    }
    validateJets(sine); validateJets(cosine);
    const sg = derivativeGrids(controls(sine, sx, sz), sx, sz);
    const cg = derivativeGrids(controls(cosine, sx, sz), sx, sz);
    // Absolute contribution envelopes survive cancellation in control differences.
    const envelope = sine.map((j, i) => j.map((v, k) => Math.abs(v) + Math.abs(cosine[i][k])));
    const eg = derivativeGrids(controls(envelope, sx, sz, true), sx, sz, true);
    for (let k = 0; k < 6; k++) {
      let maximum = 0;
      for (let z = 0; z < sg[k].length; z++) for (let x = 0; x < sg[k][z].length; x++) {
        maximum = Math.max(maximum, Math.hypot(sg[k][z][x], cg[k][z][x])
          + eg[k][z][x]*128*Number.EPSILON);
      }
      totals[k] += maximum;
    }
  }
  const errorGrids = derivativeGrids(controls(errors, sx, sz, true), sx, sz, true);
  for (let k = 0; k < 6; k++) {
    totals[k] = (totals[k] + Math.max(...errorGrids[k].flat()))
      * (1 + 128*Number.EPSILON) + (coefficients.length ? Number.MIN_VALUE : 0);
    finite(totals[k], 'bound');
  }
  const [heightM, dx, dz, xx, xz, zz] = totals;
  const slope = Math.hypot(dx, dz)*(1 + 128*Number.EPSILON);
  const curvaturePerM = Math.max(xx+xz, zz+xz)*(1 + 128*Number.EPSILON);
  finite(slope, 'slope bound'); finite(curvaturePerM, 'curvature bound');
  return { heightM, dx, dz, xx, xz, zz, slope, curvaturePerM };
}

/** Binding-free WGSL. Host validates jets, spacing, extents and finite inputs.
 * Cell returns vec3(height,dx,dz); jets are vec4(h,hx,hz,hxz), 00,10,01,11.
 */
export function rippleHermiteWgslSource(prefix = 'airRippleHermite') {
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(prefix)) throw new RangeError('invalid WGSL prefix');
  return `fn ${prefix}Basis(t: f32) -> vec4<f32> {
  return vec4<f32>(2.0*t*t*t-3.0*t*t+1.0, t*t*t-2.0*t*t+t,
    -2.0*t*t*t+3.0*t*t, t*t*t-t*t);
}
fn ${prefix}Derivative(t: f32) -> vec4<f32> {
  return vec4<f32>(6.0*t*t-6.0*t, 3.0*t*t-4.0*t+1.0,
    -6.0*t*t+6.0*t, 3.0*t*t-2.0*t);
}
fn ${prefix}Cell(jets: array<vec4<f32>, 4>, spacingM: vec2<f32>, uv: vec2<f32>) -> vec3<f32> {
  let bx = ${prefix}Basis(uv.x); let bz = ${prefix}Basis(uv.y);
  let dbx = ${prefix}Derivative(uv.x); let dbz = ${prefix}Derivative(uv.y);
  let sx = spacingM.x; let sz = spacingM.y;
  let c0 = vec4<f32>(jets[0].x, jets[0].y*sx, jets[1].x, jets[1].y*sx);
  let c1 = vec4<f32>(jets[0].z*sz, (jets[0].w*sx)*sz, jets[1].z*sz, (jets[1].w*sx)*sz);
  let c2 = vec4<f32>(jets[2].x, jets[2].y*sx, jets[3].x, jets[3].y*sx);
  let c3 = vec4<f32>(jets[2].z*sz, (jets[2].w*sx)*sz, jets[3].z*sz, (jets[3].w*sx)*sz);
  let rows = vec4<f32>(dot(c0,bx), dot(c1,bx), dot(c2,bx), dot(c3,bx));
  let dxRows = vec4<f32>(dot(c0,dbx), dot(c1,dbx), dot(c2,dbx), dot(c3,dbx));
  return vec3<f32>(dot(rows,bz), dot(dxRows,bz)/sx, dot(rows,dbz)/sz);
}
fn ${prefix}EdgeRamp(distanceM: f32, fadeWidthM: f32) -> vec2<f32> {
  if (distanceM <= 0.0) { return vec2<f32>(0.0); }
  if (distanceM >= fadeWidthM) { return vec2<f32>(1.0, 0.0); }
  let t = distanceM/fadeWidthM;
  return vec2<f32>(t*t*t*(10.0+t*(-15.0+6.0*t)),
    30.0*t*t*(1.0-t)*(1.0-t)/fadeWidthM);
}
fn ${prefix}Taper(positionM: vec2<f32>, extentM: vec2<f32>, fadeWidthM: f32) -> vec3<f32> {
  if (any(positionM <= vec2<f32>(0.0)) || any(positionM >= extentM)) { return vec3<f32>(0.0); }
  let l = ${prefix}EdgeRamp(positionM.x, fadeWidthM);
  let r = ${prefix}EdgeRamp(extentM.x-positionM.x, fadeWidthM);
  let b = ${prefix}EdgeRamp(positionM.y, fadeWidthM);
  let t = ${prefix}EdgeRamp(extentM.y-positionM.y, fadeWidthM);
  return vec3<f32>((l.x*r.x)*(b.x*t.x),
    (l.y*r.x-l.x*r.y)*(b.x*t.x), (l.x*r.x)*(b.y*t.x-b.x*t.y));
}
fn ${prefix}ApplyTaper(sample: vec3<f32>, taper: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(sample.x*taper.x,
    sample.y*taper.x+sample.x*taper.y, sample.z*taper.x+sample.x*taper.z);
}
`;
}
