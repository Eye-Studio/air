import test from 'node:test';
import assert from 'node:assert/strict';
import { boundCubeHeightInterpolation as bound } from '../engine/terrain/cube-height-interpolation-error.mjs';

const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
const degrees = 180 / Math.PI;
// Independent face map and direct source/triangle evaluation, not a second
// implementation of the error formula.
function cube(face, u, v) {
  return { px: [1, v, -u], nx: [-1, v, u], py: [u, 1, -v],
    ny: [u, -1, v], pz: [u, v, 1], nz: [-u, v, -1] }[face];
}
const norm = p => Math.hypot(...p);
const scale = (p, a) => p.map(x => x * a);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const mix = (values, w) => values[0].map((_, k) =>
  values.reduce((sum, p, i) => sum + w[i] * p[k], 0));
const scalarMix = (values, w) => values.reduce((sum, h, i) => sum + w[i] * h, 0);
function point(cell, [s, t]) {
  const n = 2 ** cell.level;
  return cube(cell.face, 2 * (cell.x + s) / n - 1, 2 * (cell.y + t) / n - 1);
}
function geographic(q, reference) {
  let longitude = Math.atan2(q[0], q[2]) * degrees;
  if (reference !== undefined) longitude += 360 * Math.round((reference - longitude) / 360);
  return [Math.atan2(q[1], Math.hypot(q[0], q[2])) * degrees, longitude];
}
const corners = [[0, 0], [1, 0], [1, 1], [0, 1]];
const ring = [[0, 0], [0.37, 0], [1, 0], [1, 0.63], [1, 1], [0.71, 1], [0, 1], [0, 0.22]];
const triangles = [
  [corners[0], corners[1], corners[2]], [corners[0], corners[2], corners[3]],
  [corners[0], corners[1], corners[3]], [corners[1], corners[2], corners[3]],
  ...ring.map((p, i) => [[0.43, 0.57], p, ring[(i + 1) % ring.length]]),
  [[0.11, 0.23], [0.92, 0.28], [0.37, 0.91]],
  [[0.1, 0.1], [0.9, 0.9], [0.500001, 0.5]],
];
const base = { cell: { face: 'pz', level: 8, x: 100, y: 90 }, radius: 6371000,
  minimumHeight: -1000, maximumHeight: 1000, residualMeters: 0, slopeLatitude: 0, slopeLongitude: 0 };

function checkDense(cell, profile, divisions = 16) {
  const { a, b, epsilon, residual = () => 0, offset = 0, radius = 6371000 } = profile;
  const origin = geographic(point(cell, [0.5, 0.5]));
  // Both angular coordinates differ from this chart center by <=180 degrees.
  // Deliberately broad input bounds avoid treating sampled extrema as proofs.
  const span = 180 * (Math.abs(a) + Math.abs(b)) + epsilon;
  const result = bound({ cell, radius, minimumHeight: offset - span, maximumHeight: offset + span,
    slopeLatitude: a, slopeLongitude: b, residualMeters: epsilon });
  assert.equal(result.arithmeticCertified, false);
  assert.equal(result.gpuAdmitted, false);
  assert.ok(Object.isFrozen(result));
  const height = q => {
    const [lat, lon] = geographic(q, origin[1]);
    return offset + a * (lat - origin[0]) + b * (lon - origin[1]) + residual(q, lat, lon, origin);
  };
  let count = 0, maxHeight = 0, maxPosition = 0, maxCovariance = 0, maxCurvature = 0;
  for (const triangle of triangles) {
    const qs = triangle.map(p => point(cell, p));
    const ns = qs.map(q => scale(q, 1 / norm(q)));
    const hs = qs.map(height);
    const ps = ns.map((n, i) => scale(n, radius + hs[i]));
    for (let i = 0; i <= divisions; i++) for (let j = 0; j <= divisions - i; j++) {
      const w = [i / divisions, j / divisions, (divisions - i - j) / divisions];
      const q = mix(qs, w), n = scale(q, 1 / norm(q)), h = height(q);
      const hbar = scalarMix(hs, w), nbar = mix(ns, w);
      const actualPosition = norm(sub(scale(n, radius + h), mix(ps, w)));
      const actualHeight = Math.abs(h - hbar);
      const actualCurvature = Math.abs(radius + hbar) * norm(sub(n, nbar));
      const covariance = norm(sub(mix(ns.map((v, k) => scale(v, hs[k])), w), scale(nbar, hbar)));
      const label = JSON.stringify({ cell, a, b, epsilon, triangle, w });
      const slack = 2e-7 + 128 * Number.EPSILON * Math.max(radius, Math.abs(h), Math.abs(hbar));
      assert.ok(actualHeight <= result.heightErrorMeters + slack, `height ${actualHeight}: ${label}`);
      assert.ok(actualCurvature <= result.curvatureMeters + slack, `curvature ${actualCurvature}: ${label}`);
      assert.ok(covariance <= result.couplingMeters + slack, `covariance ${covariance}: ${label}`);
      assert.ok(actualPosition <= result.positionErrorMeters + slack, `position ${actualPosition}: ${label}`);
      count++;
      maxHeight = Math.max(maxHeight, actualHeight);
      maxPosition = Math.max(maxPosition, actualPosition);
      maxCovariance = Math.max(maxCovariance, covariance);
      maxCurvature = Math.max(maxCurvature, actualCurvature);
    }
  }
  return { count, maxHeight, maxPosition, maxCovariance, maxCurvature, result };
}

test('dense affine charts: six faces, face seams, both diagonals, split fans and skinny triangles', t => {
  let count = 0, maxHeight = 0, maxCovariance = 0;
  for (const face of faces) for (const [level, x, y] of [[0, 0, 0], [3, 0, 7], [8, 255, 1], [12, 1729, 3071]]) {
    if (level === 0 && ['py', 'ny'].includes(face)) continue;
    for (const [a, b] of [[0, 0], [5000, -7000], [-9000, 11000]]) {
      const r = checkDense({ face, level, x, y }, { a, b, epsilon: 0, radius: 1e8 });
      count += r.count; maxHeight = Math.max(maxHeight, r.maxHeight);
      maxCovariance = Math.max(maxCovariance, r.maxCovariance);
    }
  }
  assert.ok(maxHeight > 1000, 'large slope chart nonlinearity must actually be exercised');
  assert.ok(maxCovariance > 100, 'nonzero height/normal covariance witness');
  t.diagnostic(`${count} direct barycentric samples; max height discrepancy ${maxHeight}m; covariance ${maxCovariance}m`);
});

test('near-polar but axis-excluding charts through level 30 remain numerically bounded', t => {
  let count = 0;
  for (const face of ['py', 'ny']) for (const level of [3, 8, 16, 24, 30]) {
    const n = 2 ** level;
    for (const [x, y] of [[n / 2 + 1, n / 2], [n / 2 - 2, n / 2 - 1]]) {
      count += checkDense({ face, level, x, y }, { a: -12000, b: 18000, epsilon: 0, radius: 1e8 }).count;
    }
  }
  t.diagnostic(`${count} near-polar samples (not an f64 certification)`);
});

test('uniform residual handles steep kinks and oscillation, not just smooth geographic polynomials', () => {
  const epsilon = 31;
  const residuals = [
    q => epsilon * (2 * Math.min(1, 100 * Math.abs(q[0] - 0.2)) - 1),
    (q, lat, lon, o) => epsilon * Math.sin(700 * (lat - o[0])) * Math.cos(1300 * (lon - o[1])),
    q => epsilon * (q[1] > 0.003 ? 1 : -1),
  ];
  for (const residual of residuals) for (const face of faces) {
    checkDense({ face, level: 8, x: 160, y: 128 },
      { a: 8000, b: -13000, epsilon, residual, radius: 1e8 });
  }
});

test('continuous kink reaches twice the supplied residual: one epsilon is unsound', () => {
  const cell = { face: 'pz', level: 18, x: 131072, y: 131072 };
  const width = 2 / 2 ** cell.level, epsilon = 123;
  const residual = q => epsilon * (1 - 4 * Math.abs(q[0] / width - 0.5));
  const r = checkDense(cell, { a: 0, b: 0, epsilon, residual });
  assert.ok(r.maxHeight > 1.999 * epsilon, 'negative control against an epsilon-only implementation');
  assert.ok(r.maxPosition > 1.99 * epsilon, 'residual survives direct 3D interpolation');
});

test('constant radial fields need curvature even with zero height interpolation residual', () => {
  for (const offset of [-6370999, -10000, 0, 50000000]) {
    const r = checkDense({ face: 'px', level: 3, x: 3, y: 4 }, { a: 0, b: 0, epsilon: 0, offset });
    assert.ok(r.maxCurvature > 0.001);
    assert.ok(r.maxPosition > 0.001);
    assert.ok(r.maxHeight < 1e-8);
    assert.ok(r.maxCovariance < 1e-7);
  }
});

test('date-line principal longitude is a discriminating negative control; unwrapped chart passes', () => {
  const cell = { face: 'nz', level: 18, x: 131071, y: 120000 };
  const qs = [point(cell, [0, 0]), point(cell, [1, 0]), point(cell, [1, 1])];
  const w = [0.5, 0.25, 0.25];
  const principal = q => 1000 * geographic(q)[1];
  const bad = Math.abs(principal(mix(qs, w)) - scalarMix(qs.map(principal), w));
  const result = bound({ ...base, cell, minimumHeight: -180000, maximumHeight: 180000, slopeLongitude: 1000 });
  assert.ok(bad > 100000);
  assert.ok(bad > result.heightErrorMeters * 1000,
    'raw atan2 is not a continuous affine geographic chart at the date line');
  const q = mix(qs, w);
  const direct = scale(q, (base.radius + principal(q)) / norm(q));
  const interpolated = mix(qs.map(p => scale(p, (base.radius + principal(p)) / norm(p))), w);
  assert.ok(norm(sub(direct, interpolated)) > result.positionErrorMeters * 1000,
    'the unspecified chart branch can invalidate the full positional bound, not only its height term');
  checkDense(cell, { a: 1000, b: 1000, epsilon: 0 });
});

test('polar-axis touching cells are rejected, including boundary-only contact at level 30', () => {
  for (const face of ['py', 'ny']) for (const level of [0, 1, 4, 16, 30]) {
    const n = 2 ** level;
    const addresses = level === 0 ? [[0, 0]] :
      [[n / 2 - 1, n / 2 - 1], [n / 2, n / 2], [n / 2 - 1, n / 2], [n / 2, n / 2 - 1]];
    for (const [x, y] of addresses) assert.throws(() => bound({ ...base, cell: { face, level, x, y } }), RangeError);
  }
});

test('malformed cells, nonfinite/coerced budgets, inverted ranges and arithmetic overflow fail closed', () => {
  for (const cell of [undefined, null, {}, 'pz', { ...base.cell, face: 'PX' },
    ...[-1, 31, 0.5, NaN, Infinity, '8', null].map(level => ({ ...base.cell, level })),
    ...['x', 'y'].flatMap(axis => [-1, 256, 0.5, NaN, Infinity, '0', null, undefined]
      .map(value => ({ ...base.cell, [axis]: value })))]) {
    assert.throws(() => bound({ ...base, cell }), RangeError);
  }
  for (const field of ['radius', 'minimumHeight', 'maximumHeight', 'residualMeters', 'slopeLatitude', 'slopeLongitude']) {
    for (const value of [NaN, Infinity, -Infinity, undefined, null, '0']) {
      assert.throws(() => bound({ ...base, [field]: value }), RangeError, `${field}=${value}`);
    }
  }
  for (const patch of [{ radius: 99999 }, { minimumHeight: 1001 }, { minimumHeight: -base.radius },
    { residualMeters: -1 }, { radius: Number.MAX_VALUE }, { slopeLongitude: Number.MAX_VALUE }]) {
    assert.throws(() => bound({ ...base, ...patch }), RangeError);
  }
  assert.throws(() => bound(), RangeError);
});

test('top-level null is rejected with the same RangeError domain contract', () => {
  assert.throws(() => bound(null), RangeError);
});
