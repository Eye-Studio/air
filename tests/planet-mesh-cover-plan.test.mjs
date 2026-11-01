import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetMeshCoverPlan as create } from '../engine/terrain/planet-mesh-cover-plan.mjs';

const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
// Independent explicit face mappings for the brute-force edge oracle.
function point(face, u, v) {
  return { px: [1, v, -u], nx: [-1, v, u], py: [u, 1, -v],
    ny: [u, -1, v], pz: [u, v, 1], nz: [-u, v, -1] }[face];
}
function edgesOf(cell) {
  const n = 2 ** cell.level, u = [2 * cell.x / n - 1, 2 * (cell.x + 1) / n - 1];
  const v = [2 * cell.y / n - 1, 2 * (cell.y + 1) / n - 1];
  return [
    ['minU', u[0], v[0], u[0], v[1]], ['maxU', u[1], v[0], u[1], v[1]],
    ['minV', u[0], v[0], u[1], v[0]], ['maxV', u[0], v[1], u[1], v[1]],
  ].map(([side, x0, y0, x1, y1]) => {
    const a = point(cell.face, x0, y0), b = point(cell.face, x1, y1);
    const axis = a.findIndex((value, k) => value !== b[k]);
    return { cell, side, a, axis, lo: Math.min(a[axis], b[axis]), hi: Math.max(a[axis], b[axis]) };
  });
}
function overlap(a, b) {
  if (a.cell === b.cell || a.axis !== b.axis
    || a.a.some((value, k) => k !== a.axis && value !== b.a[k])) return 0;
  return Math.max(0, Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo));
}
function verify(plan) {
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.cells));
  const unit = 2 ** 30;
  for (const face of faces) {
    const cells = plan.cells.filter(cell => cell.face === face);
    const bounds = cells.map(cell => {
      const width = unit / 2 ** cell.level;
      return [cell.x * width, cell.y * width, (cell.x + 1) * width, (cell.y + 1) * width];
    });
    let area = 0n;
    for (let i = 0; i < bounds.length; i++) {
      const a = bounds[i];
      assert.ok(a[0] >= 0 && a[1] >= 0 && a[2] <= unit && a[3] <= unit);
      area += BigInt(a[2] - a[0]) * BigInt(a[3] - a[1]);
      for (let j = i + 1; j < bounds.length; j++) {
        const b = bounds[j];
        assert.ok(Math.min(a[2], b[2]) <= Math.max(a[0], b[0])
          || Math.min(a[3], b[3]) <= Math.max(a[1], b[1]), 'no overlapping face interiors or ancestors');
      }
    }
    assert.equal(area, BigInt(unit) ** 2n, 'exact whole-face coverage through level30');
  }
  const edges = plan.cells.flatMap(edgesOf);
  let seamPairs = 0, refinedSides = 0;
  for (const edge of edges) {
    let covered = 0, finer = false;
    for (const other of edges) {
      const amount = overlap(edge, other);
      if (!amount) continue;
      covered += amount;
      assert.ok(Math.abs(edge.cell.level - other.cell.level) <= 1, 'balanced edge, including cube joins');
      finer ||= other.cell.level > edge.cell.level;
      if (edge.cell.face !== other.cell.face) seamPairs++;
    }
    assert.equal(covered, edge.hi - edge.lo, 'every full edge covered exactly once by neighbors');
    assert.equal(edge.cell.edgeRefinement[edge.side], finer, 'mask equals actual finer edge adjacency');
    if (finer) refinedSides++;
  }
  for (const cell of plan.cells) {
    assert.ok(Object.isFrozen(cell) && Object.isFrozen(cell.edgeRefinement));
    assert.deepEqual(Object.keys(cell.edgeRefinement), ['minU', 'maxU', 'minV', 'maxV']);
  }
  return { seamPairs, refinedSides };
}

test('six unsplit roots are the complete frozen globe with no refined edges', () => {
  const plan = create({ generation: 'roots', maxLeaves: 6, maxLevel: 0 });
  assert.equal(plan.generation, 'roots');
  assert.deepEqual(plan.cells.map(({ face, level, x, y }) => ({ face, level, x, y })),
    faces.map(face => ({ face, level: 0, x: 0, y: 0 })));
  assert.deepEqual(verify(plan), { seamPairs: 24, refinedSides: 0 });
});

test('requested level is represented without splitting its target and duplicate requests are idempotent', () => {
  const target = { face: 'pz', level: 1, x: 1, y: 0 };
  const plan = create({ generation: 'one', refine: [target] });
  assert.equal(plan.cells.length, 9);
  assert.ok(plan.cells.some(cell => cell.face === target.face && cell.level === 1 && cell.x === 1 && cell.y === 0));
  assert.ok(plan.cells.every(cell => cell.level <= 1));
  assert.deepEqual(create({ generation: 'one', refine: [target, target] }), plan);
  verify(plan);
});

test('deep corner path balances reversed cube joins and produces exact edge masks', () => {
  const plan = create({ generation: 'corner', refine: [{ face: 'px', level: 6, x: 0, y: 0 }], maxLeaves: 512 });
  const result = verify(plan);
  assert.ok(result.refinedSides > 0 && result.seamPairs > 24);
  assert.ok(plan.cells.some(cell => cell.face === 'pz' && cell.level >= 5), 'px minU joins pz maxU');
  assert.ok(plan.cells.some(cell => cell.face === 'ny' && cell.level >= 5), 'px minV joins ny with reversed parameter');
  assert.ok(!plan.cells.some(cell => cell.level > 6), 'balance does not refine beyond demand');
});

test('several faces and interior paths remain a gap-free nonoverlapping antichain independent of request order', () => {
  const refine = [{ face: 'nz', level: 4, x: 5, y: 9 }, { face: 'py', level: 3, x: 0, y: 7 },
    { face: 'nx', level: 3, x: 7, y: 0 }, { face: 'nz', level: 2, x: 1, y: 2 }];
  const plan = create({ generation: 'multi', refine, maxLeaves: 512 });
  assert.deepEqual(create({ generation: 'multi', refine: [...refine].reverse(), maxLeaves: 512 }), plan);
  verify(plan);
});

test('corner-only contact does not force diagonal coarse cells to split', () => {
  const plan = create({ generation: 'corner-only', refine: [{ face: 'pz', level: 3, x: 3, y: 3 }] });
  assert.ok(plan.cells.some(cell => cell.face === 'pz' && cell.level === 1 && cell.x === 1 && cell.y === 1),
    'diagonal level1 cell only touches the level3 demand at a point');
  verify(plan);
});

test('level30 coordinates retain exact integer addresses without bit truncation', () => {
  const target = { face: 'nz', level: 30, x: 2 ** 30 - 1, y: 2 ** 29 + 17 };
  const plan = create({ generation: 'level30', refine: [target], maxLeaves: 4096 });
  assert.ok(plan.cells.length > 128 && plan.cells.length <= 4096);
  assert.ok(plan.cells.some(cell => cell.face === target.face && cell.level === 30
    && cell.x === target.x && cell.y === target.y));
  verify(plan);
});

test('leaf budget includes required balancing and failed plans do not change caller inputs', () => {
  const options = { generation: 'budget', refine: [{ face: 'px', level: 4, x: 0, y: 0 }], maxLeaves: 18 };
  const before = structuredClone(options);
  // Six roots + four demand splits fit exactly; required seam balance does not.
  assert.throws(() => create(options), /leaf budget/);
  assert.deepEqual(options, before);
  assert.throws(() => create({ generation: 'small', maxLeaves: 6, refine: [{ face: 'py', level: 1, x: 0, y: 0 }] }), /budget/);
  const complete = create({ ...options, maxLeaves: 512 });
  assert.throws(() => create({ ...options, maxLeaves: complete.cells.length - 1 }), /budget/);
  assert.deepEqual(create({ ...options, maxLeaves: complete.cells.length }), complete);
});

test('plain finite integer schemas, generation and allocation limits fail closed', () => {
  assert.throws(() => create(), /generation/);
  for (const generation of ['', ' ', 'bad\n', 1, null, 'x'.repeat(1025)]) {
    assert.throws(() => create({ generation }), /generation/);
  }
  for (const maxLeaves of [5, 4097, 6.5, NaN, Infinity, '128']) {
    assert.throws(() => create({ generation: 'x', maxLeaves }), /budget/);
  }
  for (const maxLevel of [-1, 31, .5, NaN, Infinity, '30']) {
    assert.throws(() => create({ generation: 'x', maxLevel }), /maxLevel/);
  }
  for (const refine of [null, {}, new Array(4097), new Array(1)]) {
    assert.throws(() => create({ generation: 'x', refine }));
  }
  const address = { face: 'px', level: 2, x: 1, y: 1 };
  for (const patch of [{ face: 'bad' }, { level: 31 }, { level: NaN }, { level: 1.5 },
    { x: -1 }, { x: 4 }, { y: Infinity }, { y: '1' }, { y: .5 }]) {
    assert.throws(() => create({ generation: 'x', refine: [{ ...address, ...patch }] }), /address/);
  }
  assert.throws(() => create({ generation: 'x', maxLevel: 1, refine: [address] }), /address/);
  let reads = 0;
  const getter = { ...address, get x() { reads++; return 1; } };
  assert.throws(() => create({ generation: 'x', refine: [getter] }), /data property/);
  assert.equal(reads, 0);
  assert.throws(() => create({ generation: 'x', refine: [Object.create(address)] }), /plain address/);
});

test('input mutation cannot alter a plan and separate plans own frozen records', () => {
  const options = { generation: 'owned', refine: [{ face: 'ny', level: 3, x: 7, y: 2 }], maxLeaves: 512 };
  const snapshot = structuredClone(options), plan = create(options), saved = structuredClone(plan);
  assert.deepEqual(options, snapshot);
  options.refine[0].x = 0; options.refine.push({ face: 'px', level: 0, x: 0, y: 0 }); options.generation = 'new';
  assert.deepEqual(plan, saved);
  const second = create(snapshot);
  assert.deepEqual(second, plan);
  assert.notEqual(second.cells[0], plan.cells[0]);
  assert.notEqual(second.cells[0].edgeRefinement, plan.cells[0].edgeRefinement);
  assert.throws(() => plan.cells.push({}), TypeError);
  assert.throws(() => { plan.cells[0].edgeRefinement.minU = true; }, TypeError);
});
