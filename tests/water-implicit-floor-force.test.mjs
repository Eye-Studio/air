import test from 'node:test';
import assert from 'node:assert/strict';
import { implicitFloorForceReference as implicit } from '../engine/water/implicit-floor-force-reference.mjs';
import { surfaceEnergyBoundaryReference as oracle } from '../engine/water/surface-energy-boundary-reference.mjs';
import { stageFloorBoundarySamples as stage } from '../engine/water/floor-boundary-samples.mjs';

const s0 = Math.fround(0.008);
const rest = s0 ** 3;
const settings = {
  spacing: 0.008, epsilon: 0.05,
  gammaFV: 0.0728, gammaFB: 0.031, gammaBV: 0.092, gammaBF: 0.047,
  floorY: 0, anchorXZ: [0, 0],
};

const pack = (points, Type = Float64Array) =>
  Type.from(points.flatMap(p => [p[0], p[1], p[2], p[3] ?? 1]));

function sampleCenter(ix, iy, iz, spacing, floorY, ax, az) {
  return [ax + (ix + 0.5) * spacing, floorY - (iy + 0.5) * spacing, az + (iz + 0.5) * spacing];
}

function closeVec(a, b, label, extra = 0) {
  assert.equal(a.length, b.length, `${label} length`);
  for (let i = 0; i < a.length; i++) {
    const scale = Math.max(1, Math.abs(a[i]), Math.abs(b[i]));
    const tol = extra + 64 * Number.EPSILON * scale;
    assert.ok(Math.abs(a[i] - b[i]) <= tol, `${label}[${i}] ${a[i]} != ${b[i]}`);
  }
}

/** Independent closed 6s union; not a global production buffer. */
function explicitFloor(fluidF, options) {
  const countF = options.countF ?? fluidF.length / 4;
  const spacing = Math.fround(options.spacing);
  const halo = 6 * spacing;
  const [ax, az] = options.anchorXZ ?? [0, 0], floorY = options.floorY;
  const hits = new Map();
  for (let i = 0; i < countF; i++) {
    const fx = +fluidF[i * 4], fy = +fluidF[i * 4 + 1], fz = +fluidF[i * 4 + 2];
    const ix0 = Math.floor((fx - halo - ax) / spacing - 0.5) - 2;
    const ix1 = Math.ceil((fx + halo - ax) / spacing - 0.5) + 2;
    const iz0 = Math.floor((fz - halo - az) / spacing - 0.5) - 2;
    const iz1 = Math.ceil((fz + halo - az) / spacing - 0.5) + 2;
    const iy0 = Math.max(0, Math.floor((floorY - (fy + halo)) / spacing - 0.5) - 2);
    const iy1 = Math.ceil((floorY - (fy - halo)) / spacing - 0.5) + 2;
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iy = iy0; iy <= iy1; iy++) {
        for (let iz = iz0; iz <= iz1; iz++) {
          const [x, y, z] = sampleCenter(ix, iy, iz, spacing, floorY, ax, az);
          if (Math.hypot(x - fx, y - fy, z - fz) <= halo * (1 + 8 * Number.EPSILON))
            hits.set(`${ix},${iy},${iz}`, [x, y, z]);
        }
      }
    }
  }
  const order = [...hits.entries()].sort((a, b) => {
    const [axx, ay, azz] = a[0].split(',').map(Number);
    const [bxx, by, bzz] = b[0].split(',').map(Number);
    return axx - bxx || ay - by || azz - bzz;
  });
  const positions = new Float64Array(order.length * 4);
  order.forEach(([, p], i) => positions.set([...p, 1], i * 4));
  return positions;
}

function explicitForces(fluidF, bodyB, options) {
  const countF = options.countF ?? fluidF.length / 4;
  const countB = options.countB ?? bodyB.length / 4;
  const floor = explicitFloor(fluidF, options);
  const total = countF + countB + floor.length / 4;
  assert.ok(total <= 512, `fixture total ${total} exceeds 512`);
  const combined = new Float64Array(countB * 4 + floor.length);
  combined.set(bodyB.subarray(0, countB * 4));
  combined.set(floor, countB * 4);
  let volumesB;
  if (options.volumesB) {
    volumesB = new Float64Array(countB + floor.length / 4);
    volumesB.set(options.volumesB);
    volumesB.fill(rest, countB);
  }
  const r = oracle(fluidF, combined, { ...options, volumesB, maxVisits: 512 });
  return { forceF: r.forceF, forceB: r.forceB.subarray(0, countB * 4), floorCount: floor.length / 4 };
}

function compare(fluidF, bodyB, options) {
  const got = implicit(fluidF, bodyB, options);
  const expected = explicitForces(fluidF, bodyB, options);
  closeVec(got.forceF, expected.forceF, 'forceF');
  closeVec(got.forceB, expected.forceB, 'forceB');
  assert.equal(got.forceF.length, (options.countF ?? fluidF.length / 4) * 4);
  assert.equal(got.forceB.length, (options.countB ?? bodyB.length / 4) * 4);
  assert.ok(Number.isInteger(got.membershipQueries) && got.membershipQueries >= 0);
  assert.ok(Number.isInteger(got.densityQueries) && got.densityQueries >= 0);
  assert.ok(Number.isInteger(got.stencilVisits) && got.stencilVisits >= 0);
  assert.equal('energy' in got, false);
  return { got, expected };
}

test('body near the finite floor halo matches explicit floor concatenation', () => {
  const [cx, cy, cz] = sampleCenter(0, 0, 0, s0, 0, 0, 0);
  const F = pack([[cx, cy + 4 * s0, cz], [cx + s0, cy + 3.5 * s0, cz]]);
  const B = pack([[cx, cy + 2 * s0, cz], [cx + 0.4 * s0, cy + s0, cz + 0.2 * s0]]);
  const { expected } = compare(F, B, settings);
  assert.ok(expected.floorCount > 0 && expected.floorCount < 200);
  const staged = stage(F, { ...settings, maxSamples: 512 });
  assert.equal(staged.count, expected.floorCount);
});

test('fractional lattice anchor preserves closed 6s membership and raw B forces', () => {
  const anchorXZ = [0.0017, -0.0023], floorY = 0.0105;
  const [cx, cy, cz] = sampleCenter(1, 0, -2, s0, floorY, ...anchorXZ);
  const F = pack([[cx + 0.3 * s0, cy + 4.2 * s0, cz - 0.1 * s0]]);
  const B = pack([[cx, cy + 1.5 * s0, cz]]);
  compare(F, B, { ...settings, floorY, anchorXZ });
});

test('separated fluid puddles keep local stencils and match the union halo', () => {
  const left = sampleCenter(0, 0, 0, s0, 0, 0, 0);
  const right = sampleCenter(140, 0, 0, s0, 0, 0, 0);
  const F = pack([
    [left[0], left[1] + 5.4 * s0, left[2]],
    [right[0], right[1] + 5.4 * s0, right[2]],
  ]);
  const B = pack([
    [left[0], left[1] + 2 * s0, left[2]],
    [right[0], right[1] + 2 * s0, right[2]],
  ]);
  const { got, expected } = compare(F, B, settings);
  assert.ok(expected.floorCount > 1);
  const gap = right[0] - left[0];
  assert.ok(gap > 12 * s0);
  assert.ok(got.densityQueries > 0 && got.densityQueries <= expected.floorCount);
  const local = F.length / 4 + B.length / 4 + got.densityQueries;
  assert.ok(got.stencilVisits <= local * 16 ** 3);
});

test('unequal glass volumes keep separate rest-volume ratios on raw B', () => {
  const [cx, cy, cz] = sampleCenter(0, 0, 0, s0, 0, 0, 0);
  const F = pack([[cx, cy + 4 * s0, cz]]);
  const B = pack([[cx, cy + 1.2 * s0, cz], [cx + s0, cy + 2 * s0, cz]]);
  const volumesF = new Float64Array([1.25 * rest]);
  const volumesB = new Float64Array([0.375 * rest, 1.5 * rest]);
  compare(F, B, { ...settings, volumesF, volumesB });
});

test('dry F=0 admits no floor and preserves glass-only raw forces', () => {
  const [cx, cy, cz] = sampleCenter(0, 0, 0, s0, 0, 0, 0);
  const F = new Float64Array();
  const B = pack([[cx, cy + s0, cz], [cx + s0, cy + 1.5 * s0, cz]]);
  const { got } = compare(F, B, settings);
  const glass = oracle(F, B, settings);
  closeVec(got.forceB, glass.forceB, 'dry forceB');
  assert.equal(got.densityQueries, 0);
  const volumesB = new Float64Array([0.5 * rest, 2 * rest]);
  compare(F, B, { ...settings, volumesB });
});

test('closed 6s membership and open 3s kernel support agree with the pair formula', () => {
  const [cx, cy, cz] = sampleCenter(0, 0, 0, s0, 0, 0, 0);
  const on = pack([[cx, cy + 6 * s0, cz]]);
  const included = explicitFloor(on, settings);
  assert.equal(included.length / 4, 1);
  closeVec(included.subarray(0, 3), pack([[cx, cy, cz]]).subarray(0, 3), 'halo center');
  compare(on, pack([[cx, cy + 2 * s0, cz]]), settings);
  const beyond = pack([[cx, cy + 6 * s0 + s0 * Number.EPSILON * 64, cz]]);
  const outer = explicitFloor(beyond, settings);
  assert.equal(outer.length, 0);
  compare(beyond, pack([[cx, cy + 2 * s0, cz]]), settings);
  const supportOn = pack([[cx, cy + 3 * s0, cz]]);
  const supportFloor = explicitFloor(supportOn, settings);
  assert.ok(supportFloor.length / 4 >= 1);
  const isolated = compare(supportOn, new Float64Array(), settings);
  const noFloor = oracle(supportOn, new Float64Array(), settings);
  closeVec(isolated.got.forceF, noFloor.forceF, 'exact support pair');
  const inside = pack([[cx, cy + 3 * s0 * (1 - 2 ** -20), cz]]);
  const coupled = compare(inside, new Float64Array(), settings);
  assert.ok(Math.hypot(coupled.got.forceF[0], coupled.got.forceF[1], coupled.got.forceF[2]) > 0);
});

test('invalid inputs, counts and unsafe local ranges reject without a floor list', () => {
  const F = pack([[0, 0.02, 0]]);
  const B = pack([[0, 0.01, 0]]);
  const originalF = F.slice(), originalB = B.slice();
  assert.throws(() => implicit(F, B, { ...settings, countF: -1 }), /count/);
  assert.throws(() => implicit(F, B, { ...settings, countB: 4 }), /count/);
  assert.throws(() => implicit(F, B, { ...settings, spacing: 0 }), /scalar/);
  assert.throws(() => implicit(F, B, { ...settings, gammaFV: -1 }), /gamma/);
  assert.throws(() => implicit(F, B, { ...settings, gammaFB: Number.NaN }), /gamma/);
  assert.throws(() => implicit(F, B, { ...settings, epsilon: 0 }), /scalar/);
  assert.throws(() => implicit(F, B, { ...settings, floorY: 5000 }), /floorY/);
  assert.throws(() => implicit(F, B, { ...settings, anchorXZ: [1] }), /anchor/);
  assert.throws(() => implicit(F, B, { ...settings, volumesF: new Float64Array([0]) }), /volume/);
  assert.throws(() => implicit(F, B, { ...settings, volumesB: [rest] }), /volume/);
  const far = pack([[4096, 0, 0]]);
  assert.throws(() => implicit(far, B, { ...settings, floorY: 0, spacing: 0.008 }), /coordinate|range|precision/);
  const tiny = { ...settings, spacing: 1e-20, floorY: 4000, anchorXZ: [4000, 4000] };
  assert.throws(() => implicit(pack([[4000, 4000, 4000]]), new Float64Array(), tiny), /precision|index|range/);
  implicit(F, B, settings);
  closeVec(F, originalF, 'input F');
  closeVec(B, originalB, 'input B');
});
