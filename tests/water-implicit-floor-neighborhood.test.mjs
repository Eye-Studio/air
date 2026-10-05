import test from 'node:test';
import assert from 'node:assert/strict';
import { stageFloorBoundarySamples } from '../engine/water/floor-boundary-samples.mjs';
import { buildBoundaryEnergyNeighborhood } from '../engine/water/boundary-energy-neighborhood.mjs';

const spacing = Math.fround(.008);
const h = 3 * spacing;
const distance = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
const center = ix => [(ix + .5) * spacing, -.5 * spacing, .5 * spacing];

test('glass nested floor density can depend on fluid beyond a 3h real CSR', () => {
  const glass = center(0), q = center(2), r = center(4);
  const near = [-3 * spacing, 1.5 * spacing, .5 * spacing];
  const far = [10 * spacing, 1.5 * spacing, .5 * spacing];
  assert.ok(distance(glass, q) < h);
  assert.ok(distance(q, r) < h);
  assert.ok(distance(q, near) < 2 * h);
  assert.ok(distance(r, near) > 2 * h);
  assert.ok(distance(q, far) > 2 * h);
  assert.ok(distance(r, far) < 2 * h);
  assert.ok(distance(glass, far) > 3 * h);
  assert.ok(distance(glass, far) < 4 * h);

  const fluid = new Float64Array([...near, 1, ...far, 1]);
  const body = new Float64Array([...glass, 1]);
  const row = support => {
    const csr = buildBoundaryEnergyNeighborhood(fluid, body, { support });
    return [...csr.neighbors.slice(csr.offsets[2], csr.offsets[3])];
  };
  assert.ok(!row(3 * h).includes(1));
  assert.ok(row(4 * h).includes(1));

  const admitted = f => {
    const floor = stageFloorBoundarySamples(f, { spacing, floorY: 0 });
    return [...Array(floor.count).keys()].some(i =>
      [0, 1, 2].every(k => floor.positions[i * 4 + k] === r[k]));
  };
  assert.equal(admitted(fluid.subarray(0, 4)), false);
  assert.equal(admitted(fluid), true);
});

test('all nested support centers rooted in fluid remain in its two-support halo', () => {
  const fluidPoint = [0, .5 * spacing, 0];
  const fluid = new Float64Array([...fluidPoint, 1]);
  const floor = stageFloorBoundarySamples(fluid, { spacing, floorY: 0 });
  const keys = new Set([...Array(floor.count).keys()].map(i =>
    [...floor.index.subarray(i * 3, i * 3 + 3)].join(',')));
  let checked = 0;
  for (let i = 0; i < floor.count; i++) {
    const q = [...floor.positions.subarray(i * 4, i * 4 + 3)];
    if (distance(q, fluidPoint) >= h) continue;
    const [ix, iy, iz] = floor.index.subarray(i * 3, i * 3 + 3);
    for (let x = ix - 3; x <= ix + 3; x++) {
      for (let y = Math.max(0, iy - 3); y <= iy + 3; y++) {
        for (let z = iz - 3; z <= iz + 3; z++) {
          const r = [(x + .5) * spacing, -(y + .5) * spacing, (z + .5) * spacing];
          if (distance(q, r) >= h) continue;
          assert.ok(keys.has([x, y, z].join(',')));
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 100);
});

test('strict 4h misses a witness admitted by the closed numerical halo', () => {
  const support = 3;
  const qY = 2.5 - 2 ** -51;
  const iY = qY + support - 2 ** -50;
  const fY = -6.5 - 2 ** -47;
  assert.ok(Math.abs(iY - qY) < support);
  assert.ok(Math.abs(qY + .5) < support);
  assert.ok(Math.abs(-.5 - fY) > 2 * support);
  assert.ok(Math.abs(iY - fY) > 4 * support);
  const fluid = new Float64Array([.5, fY, .5, 1]);
  const body = new Float64Array([.5, iY, .5, 1]);
  const staged = stageFloorBoundarySamples(fluid, { spacing: 1, floorY: 0 });
  assert.ok([...Array(staged.count).keys()].some(i =>
    staged.positions[i * 4] === .5 && staged.positions[i * 4 + 1] === -.5
      && staged.positions[i * 4 + 2] === .5));
  const includes = radius => {
    const csr = buildBoundaryEnergyNeighborhood(fluid, body, { support: radius });
    return [...csr.neighbors.slice(csr.offsets[1], csr.offsets[2])].includes(0);
  };
  assert.equal(includes(4 * support), false);
  assert.equal(includes(4 * support * (1 + 32 * Number.EPSILON)), true);
});
