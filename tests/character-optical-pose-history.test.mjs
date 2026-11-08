import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterOpticalPoseHistory as create } from '../engine/character/optical-pose-history.mjs';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';

const positions = () => new Float32Array([1, 2, 3, -4, 5, 6, 7, -8, 9]);
const matrix = (x = 0, y = 0, z = 0) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
const options = extra => ({ indices: new Uint32Array([0, 1, 2]), vertexCount: 3, ...extra });
const input = (generation = 1, extra = {}) => ({ positions: positions(), modelMatrix: matrix(), renderOrigin: { x: 0, y: 0, z: 0 }, generation, ...extra });
const readPositions = ticket => new Float32Array(ticket.previousGeometry.data.buffer, 64, 9).slice();
function reference(local, m, beforeOrigin, currentOrigin) {
  const result = new Float32Array(local.length), delta = ['x', 'y', 'z'].map(k => beforeOrigin[k] - currentOrigin[k]);
  for (let i = 0; i < local.length; i += 3) for (let axis = 0; axis < 3; axis++)
    result[i + axis] = (m[12 + axis] + m[axis] * local[i] + m[4 + axis] * local[i + 1] + m[8 + axis] * local[i + 2]) + delta[axis];
  return result;
}
const words = data => new Uint32Array(data.buffer, data.byteOffset, data.length);

test('Off has zero typed payload; exact budget admission and topology remain stable across lazy re-enable', () => {
  const source = new Uint32Array([0, 1, 2]), history = create(options({ indices: source })); source.fill(0);
  assert.equal(history.getStatus().bytes, 0); assert.equal(history.prepare(), false); assert.equal(history.getStatus().enabled, false);
  assert.throws(() => history.snapshot(input()), /not enabled/);
  assert.equal(history.prepare({ enabled: true }), true); assert.equal(history.getStatus().bytes, 112 + 3 * 36 + 128 + 48);
  const first = history.snapshot(input()); assert.deepEqual([...first.previousGeometry.data.slice(25)], [0, 1, 2]);
  const canonical = createCharacterPreviousGeometry(options()); assert.equal(first.previousGeometry.topologyId, canonical.topologyId);
  first.commit(); const packet = first.previousGeometry;
  history.prepare({ enabled: false }); assert.equal(history.getStatus().bytes, 0); assert.equal(history.getStatus().lastGeneration, 1);
  history.prepare({ enabled: true }); const next = history.snapshot(input(2));
  assert.notEqual(next.previousGeometry, packet); assert.equal(next.previousGeometry.topologyId, packet.topologyId);
  assert.deepEqual([...next.previousGeometry.data.slice(25)], [0, 1, 2]); assert.equal(next.previousValid, false);
  next.discard(); history.dispose(); assert.equal(history.getStatus().bytes, 0);
  const exact = create(options({ maxRetainedBytes: 396 })); exact.prepare({ enabled: true }); exact.dispose();
  const small = create(options({ maxRetainedBytes: 395 })); assert.equal(small.prepare(), false);
  assert.throws(() => small.prepare({ enabled: true }), /budget/); assert.equal(small.getStatus().bytes, 0); assert.equal(small.getStatus().enabled, false);
});

test('previous presented root rotation and translation are retained rather than using the current root', () => {
  const history = create(options()); history.prepare({ enabled: true });
  const m = new Float32Array([0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1]);
  const old = input(1, { modelMatrix: m }), first = history.snapshot(old);
  assert.equal(first.previousValid, false); assert.equal(first.previousGeneration, 0);
  assert.deepEqual(readPositions(first), reference(old.positions, m, old.renderOrigin, old.renderOrigin)); first.commit();
  const secondInput = input(2, { modelMatrix: matrix(100, 200, 300), positions: Float32Array.from(positions(), v => v * 2) });
  const second = history.snapshot(secondInput); assert.equal(second.previousValid, true);
  assert.equal(second.previousGeometry.data[7], 1);
  assert.deepEqual(readPositions(second), reference(old.positions, m, old.renderOrigin, secondInput.renderOrigin));
  assert.notDeepEqual(readPositions(second), reference(old.positions, secondInput.modelMatrix, old.renderOrigin, secondInput.renderOrigin));
  assert.deepEqual(second.currentPositions, secondInput.positions); second.discard(); history.dispose();
});

test('translation-first F64 association matches BVH bits, then rebases large JS-double origins before one F32 store', () => {
  const history = create(options()); history.prepare({ enabled: true });
  const oldOrigin = { x: 1e12 + .125, y: -1e12 + .25, z: 2 ** 45 + .5 };
  const m = matrix(2 ** 24, -31.25, .125); m[4] = -1; m[9] = .5;
  const local = positions(); local[0] = 1; local[1] = 2 ** 24;
  const first = history.snapshot(input(1, { positions: local, modelMatrix: m, renderOrigin: oldOrigin }));
  // Reassociation to m0*x+m4*y+...+m12 is deliberately not the reference.
  assert.deepEqual(words(readPositions(first)), words(reference(local, m, oldOrigin, oldOrigin))); first.commit();
  const newOrigin = { x: oldOrigin.x + .375, y: oldOrigin.y - 1024.5, z: oldOrigin.z + .25 };
  const second = history.snapshot(input(2, { renderOrigin: newOrigin }));
  assert.equal(second.previousValid, true);
  assert.deepEqual(words(readPositions(second)), words(reference(local, m, oldOrigin, newOrigin)));
  assert.deepEqual(second.currentRenderOrigin, newOrigin); second.discard(); history.dispose();
});

test('snapshot owns current data; input mutation cannot alter its pending or committed geometry', () => {
  const history = create(options()); history.prepare({ enabled: true }); const source = input(), saved = structuredClone(source);
  source.positions[0] = -0; saved.positions[0] = -0;
  const ticket = history.snapshot(source); assert.ok(Object.isFrozen(ticket) && Object.isFrozen(ticket.currentRenderOrigin));
  assert.equal(words(ticket.currentPositions)[0], 0x80000000);
  source.positions.fill(99); source.modelMatrix.fill(99); source.renderOrigin.x = 99;
  assert.deepEqual(ticket.currentPositions, saved.positions); assert.deepEqual(ticket.currentModelMatrix, saved.modelMatrix);
  assert.deepEqual(ticket.currentRenderOrigin, saved.renderOrigin); ticket.commit();
  const next = history.snapshot(input(2)); assert.deepEqual(readPositions(next), reference(saved.positions, saved.modelMatrix, saved.renderOrigin, input().renderOrigin));
  next.discard(); history.dispose();
});

test('pending, discard, gaps, reset, Off and stale tickets preserve lifetime generation semantics', () => {
  const h = create(options()); h.prepare({ enabled: true }); const a = h.snapshot(input());
  assert.equal(h.getStatus().pending, true); assert.throws(() => h.snapshot(input(2)), /pending/);
  a.discard(); assert.equal(h.getStatus().lastGeneration, 0); assert.throws(() => a.commit(), /stale/);
  const b = h.snapshot(input()); b.commit(); assert.equal(h.getStatus().lastGeneration, 1); assert.throws(() => b.discard(), /stale/);
  const abandoned = h.snapshot(input(2)); abandoned.discard();
  const retry = h.snapshot(input(2)); assert.equal(retry.previousValid, true); retry.discard();
  const gapInput = input(4, { modelMatrix: matrix(17, 18, 19) }), gap = h.snapshot(gapInput);
  assert.equal(gap.previousValid, false); assert.equal(gap.previousGeneration, 3); assert.equal(gap.previousGeometry.data[7], 3);
  assert.deepEqual(readPositions(gap), reference(gapInput.positions, gapInput.modelMatrix, gapInput.renderOrigin, gapInput.renderOrigin)); gap.commit();
  h.reset(); assert.equal(h.getStatus().lastGeneration, 4); assert.throws(() => h.snapshot(input(4)), /increase/);
  const afterReset = h.snapshot(input(5)); assert.equal(afterReset.previousValid, false);
  h.prepare({ enabled: false }); assert.throws(() => afterReset.commit(), /stale/);
  h.prepare({ enabled: true }); assert.throws(() => h.snapshot(input(4)), /increase/);
  const next = h.snapshot(input(5)); assert.equal(next.previousValid, false); h.reset(); assert.throws(() => next.discard(), /stale/);
  h.dispose(); h.dispose(); assert.equal(h.getStatus().bytes, 0);
  assert.throws(() => h.prepare({ enabled: true }), /disposed/); assert.throws(() => h.reset(), /disposed/);
});

test('failed snapshots leave packet, presented state and writable slot contents unchanged', () => {
  const history = create(options()); history.prepare({ enabled: true }); const a = history.snapshot(input()); a.commit();
  const b = history.snapshot(input(2)); b.discard();
  const data = b.previousGeometry.data.slice(), local = b.currentPositions.slice(), model = b.currentModelMatrix.slice();
  const mutations = [v => { v.positions[1] = NaN; }, v => { v.modelMatrix[12] = Infinity; }, v => { v.modelMatrix[3] = 1; },
    v => { v.renderOrigin.y = NaN; }, v => { v.generation = 0; },
    v => { v.modelMatrix[0] = 3e38; v.positions[0] = 3e38; }];
  for (const mutate of mutations) {
    const value = input(2); mutate(value); assert.throws(() => history.snapshot(value));
    assert.deepEqual(b.previousGeometry.data, data); assert.deepEqual(b.currentPositions, local); assert.deepEqual(b.currentModelMatrix, model);
    assert.equal(history.getStatus().lastGeneration, 1); assert.equal(history.getStatus().pending, false);
  }
  history.reset(); const huge = input(2); huge.modelMatrix[0] = 3e38; huge.positions[0] = 3e38;
  assert.throws(() => history.snapshot(huge), /overflow/); assert.deepEqual(b.previousGeometry.data, data);
  const valid = history.snapshot(input(2)); valid.discard(); history.dispose();
});

test('constructor and enabled snapshot validate bounded owned topology, finite affine data and exact option shapes', () => {
  for (const value of [null, [], false, {}, { ...options(), extra: 1 }]) assert.throws(() => create(value));
  for (const vertexCount of [0, -1, 1.5, 131073, NaN, '3']) assert.throws(() => create(options({ vertexCount })));
  for (const indices of [[], new Float32Array([0, 1, 2]), new Uint32Array(0), new Uint32Array([0, 1]), new Uint32Array([0, 1, 3]),
    new Uint32Array(131073 * 3), new Uint32Array(new SharedArrayBuffer(12))]) assert.throws(() => create(options({ indices })));
  for (const maxRetainedBytes of [0, -1, .5, NaN, Infinity, '1000']) assert.throws(() => create(options({ maxRetainedBytes })));
  const h = create(options()); for (const value of [null, [], { enabled: 1 }, { enabled: true, extra: 0 }]) assert.throws(() => h.prepare(value));
  h.prepare({ enabled: true });
  for (const mutate of [v => { v.positions = Array.from(v.positions); }, v => { v.positions = new Float32Array(8); },
    v => { v.positions = new Float32Array(new SharedArrayBuffer(36)); }, v => { v.modelMatrix = new Float32Array(15); },
    v => { v.modelMatrix[15] = 0; }, v => { v.renderOrigin = [0, 0, 0]; }, v => { delete v.renderOrigin.z; },
    v => { v.extra = 1; }, v => { v.generation = 0xffffffff; }, v => { v.generation = 1.5; }]) {
    const v = input(); mutate(v); assert.throws(() => h.snapshot(v));
  }
  const end = h.snapshot(input(0xfffffffe)); assert.equal(end.previousValid, false); end.commit();
  assert.throws(() => h.snapshot(input(0xffffffff))); h.prepare({ enabled: false }); h.prepare({ enabled: true });
  assert.throws(() => h.snapshot(input(1)), /increase/); h.dispose();
});
