import test from 'node:test';
import assert from 'node:assert/strict';
import { planLiquidSurfaceBricks, liquidSurfaceBrickNode } from '../engine/water/surface-bricks.mjs';
import { inspectLiquidSurfaceBricks } from '../native/tools/inspect-liquid-surface-bricks.mjs';

const pack = points => new Float32Array(points.flatMap(p => [...p, 1]));

test('sparse liquid allocation is deterministic under particle permutations and duplicates', () => {
  const points = [[0, 0, 0], [2, .1, -.5], [-.03, .002, .02]];
  const a = planLiquidSurfaceBricks(pack(points));
  const b = planLiquidSurfaceBricks(pack([...points].reverse().concat(points)));
  assert.deepEqual(a.descriptors, b.descriptors);
  assert.equal(a.nodeCount, a.brickCount * 729);
  assert.ok(a.nodeCount < 100000);
});

test('every particle influence box is covered by bricks on the actual f32 lattice', () => {
  const positions = pack([[0, 0, 0], [.015999999, -.016000002, .032], [2.415, -.005, -1.7]]);
  const plan = planLiquidSurfaceBricks(positions, { influenceM: .006 });
  const keys = new Set();
  for (let i = 0; i < plan.brickCount; i++) keys.add([...plan.descriptors.slice(i * 4, i * 4 + 3)].join(','));
  // Independent point coverage, including corners and interior planes, not a
  // mirrored floor/ceil allocator.
  for (let p = 0; p < positions.length; p += 4) {
    for (const x of [-1, -.5, 0, .5, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
      const q = [x, y, z].map((v, k) => positions[p + k] + v * plan.influenceM);
      assert.ok([...keys].some(key => {
        const b = key.split(',').map(Number);
        return q.every((v, k) => v >= Math.fround(plan.stepM * b[k] * 8)
          && v <= Math.fround(plan.stepM * (b[k] * 8 + 8)));
      }), `uncovered influence point ${q}`);
    }
  }
});

test('adjacent sparse bricks duplicate exactly the same f32 border nodes', () => {
  const plan = planLiquidSurfaceBricks(pack([[.031, -.002, 0]]));
  const lookup = new Map();
  for (let i = 0; i < plan.brickCount; i++) lookup.set([...plan.descriptors.slice(i * 4, i * 4 + 3)].join(','), i);
  let checked = 0;
  for (let i = 0; i < plan.brickCount; i++) {
    const b = [...plan.descriptors.slice(i * 4, i * 4 + 3)];
    for (let axis = 0; axis < 3; axis++) {
      const next = [...b]; next[axis]++;
      const neighbor = lookup.get(next.join(','));
      if (neighbor === undefined) continue;
      for (let u = 0; u <= 8; u++) for (let v = 0; v <= 8; v++) {
        const a = [u, v]; a.splice(axis, 0, 8);
        const c = [...a]; c[axis] = 0;
        assert.deepEqual(liquidSurfaceBrickNode(plan, i, a), liquidSurfaceBrickNode(plan, neighbor, c));
        checked++;
      }
    }
  }
  assert.ok(checked > 0);
});

test('empty surface is empty; work and storage exhaustion reject without coarsening', () => {
  assert.equal(planLiquidSurfaceBricks(pack([])).nodeCount, 0);
  assert.throws(() => planLiquidSurfaceBricks(pack([[0, 0, 0]]), { candidateBudget: 1 }), /work capacity/);
  assert.throws(() => planLiquidSurfaceBricks(pack([[0, 0, 0]]), { nodeCapacity: 729 }), /node capacity/);
  assert.throws(() => planLiquidSurfaceBricks(pack([[4096, 0, 0]])), /rebased/);
  assert.throws(() => planLiquidSurfaceBricks(pack([[1, 0, 0]]), { stepM: 1e-12 }), /integer lattice/);
});

test('invalid metrics, particles and addresses cannot produce an allocation packet', () => {
  for (const options of [{ stepM: NaN }, { influenceM: 0 }, { cellsPerBrick: 17 },
    { nodeCapacity: Infinity }, { candidateBudget: 0 }, { stepM: 1e-100 }]) {
    assert.throws(() => planLiquidSurfaceBricks(pack([[0, 0, 0]]), options), RangeError);
  }
  assert.throws(() => planLiquidSurfaceBricks(new Float32Array([0, 0, NaN, 1])), TypeError);
  assert.throws(() => planLiquidSurfaceBricks([0, 0, 0, 1]), TypeError);
  const plan = planLiquidSurfaceBricks(pack([[0, 0, 0]]));
  assert.throws(() => liquidSurfaceBrickNode(plan, -1, [0, 0, 0]), RangeError);
  assert.throws(() => liquidSurfaceBrickNode(plan, 0, [9, 0, 0]), RangeError);
  assert.throws(() => liquidSurfaceBrickNode(plan, 0, new Array(3)), RangeError);
  assert.throws(() => planLiquidSurfaceBricks(pack([[0, 0, 0]]), { stepM: 4.5e37 }), /overflow/);
});

test('snapshot allocation rejects failed physics and JSON nulls, not merely failed storage', () => {
  const record = { name: 'one', actual: [0, 0, 0, 1, 0, 0, 0, 0], status: [0, 1, 0, 0] };
  const report = inspectLiquidSurfaceBricks(record);
  assert.equal(report.particleCount, 1);
  assert.equal(report.renderingChanged, false);
  assert.equal(report.scalarBytes, report.nodeCount * 4);
  assert.throws(() => inspectLiquidSurfaceBricks({ ...record, status: [1, 1, 0, 0] }), TypeError);
  assert.throws(() => inspectLiquidSurfaceBricks({ ...record, actual: [0, 0, null, 1, 0, 0, 0, 0] }), TypeError);
  assert.throws(() => inspectLiquidSurfaceBricks({ ...record, actual: [0, 0, 0, 1] }), TypeError);
  const holes = [...record.actual]; delete holes[2];
  assert.throws(() => inspectLiquidSurfaceBricks({ ...record, actual: holes }), TypeError);
  const oversized = new Array(8193 * 8);
  Object.defineProperty(oversized, 0, { get() { throw new Error('oversized data was scanned'); } });
  assert.throws(() => inspectLiquidSurfaceBricks({ ...record, actual: oversized }), TypeError);
});
