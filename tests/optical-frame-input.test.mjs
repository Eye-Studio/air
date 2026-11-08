import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotOpticalFrameInput as snapshot } from '../engine/render/optical-frame-input.mjs';

const view = () => ({ width: 13, height: 9 });
function input() {
  return { pose: { generation: 3 }, frame: { generation: 3, viewId: 'mono', sceneEpoch: 1, opticsEpoch: 2, transportEpoch: 3, originEpoch: 4 },
    sequence: { sampleIndex: 2, count: 16, seed: 0xffffffff, enabled: true },
    reactivePlan: { frameBytes: new Uint8Array(new Uint32Array([0, 0, 13, 9, 12, 8, 31, 4]).buffer),
      tileBytes: new Uint32Array([1, 0, 1, 0]), reasons: ['caller metadata not retained'] }, staticWorld: true, spheres: false };
}

test('snapshots epochs, normalized sequence and reactive bytes; only pose remains borrowed', () => {
  const source = input(), result = snapshot(source, view());
  assert.equal(result.pose, source.pose);
  for (const object of [result, result.frame, result.sequence, result.reactivePlan]) assert.ok(Object.isFrozen(object));
  assert.notEqual(result.frame, source.frame); assert.notEqual(result.sequence, source.sequence);
  assert.notEqual(result.reactivePlan.frameBytes.buffer, source.reactivePlan.frameBytes.buffer);
  assert.notEqual(result.reactivePlan.tileBytes.buffer, source.reactivePlan.tileBytes.buffer);
  const expectedFrame = { ...result.frame }, expectedSequence = { ...result.sequence }, expectedBytes = result.reactivePlan.frameBytes.slice();
  source.frame.opticsEpoch = 99; source.sequence.seed = 42;
  source.reactivePlan.frameBytes.fill(255); source.reactivePlan.tileBytes.fill(9);
  source.staticWorld = false; source.spheres = true;
  assert.deepEqual(result.frame, expectedFrame); assert.deepEqual(result.sequence, expectedSequence);
  assert.deepEqual(result.reactivePlan.frameBytes, expectedBytes);
  assert.deepEqual([...result.reactivePlan.tileBytes], [1, 0, 1, 0]);
  assert.equal(result.staticWorld, true); assert.equal(result.spheres, false);
  assert.equal(result.reactivePlan.reasons, undefined);
});

test('sequence packer defaults are explicit, strict and fresh', () => {
  const source = input(); source.sequence = { sampleIndex: 0, count: 4 };
  const a = snapshot(source, view()), b = snapshot(source, view());
  assert.deepEqual(a.sequence, { sampleIndex: 0, count: 4, seed: 0, enabled: false });
  assert.notEqual(a.sequence, b.sequence); assert.notEqual(a.reactivePlan.frameBytes, b.reactivePlan.frameBytes);
  for (const mutation of [s => { s.count = 5; }, s => { s.sampleIndex = 4; }, s => { s.seed = -1; },
    s => { s.seed = null; }, s => { s.enabled = null; }, s => { s.enabled = 0; }, s => { s.extra = true; }]) {
    const bad = input(); bad.sequence = { sampleIndex: 0, count: 4 }; mutation(bad.sequence);
    assert.throws(() => snapshot(bad, view()));
  }
});

test('rejects generation mismatch and malformed six-field epochs', () => {
  for (const mutation of [s => { s.pose.generation = 2; }, s => { s.pose.generation = '3'; },
    s => { s.frame.generation = 0xffffffff; }, s => { s.frame.sceneEpoch = null; },
    s => { delete s.frame.originEpoch; }, s => { s.frame.camera = 0; }, s => { s.frame.viewId = ''; }]) {
    const bad = input(); mutation(bad); assert.throws(() => snapshot(bad, view()));
  }
});

test('matches graph packet checks including odd views, flags, radius and tile capacities', () => {
  for (const [word, value] of [[0, 1], [1, 1], [2, 14], [3, 8], [4, 13], [5, 9], [6, 32], [7, 3]]) {
    const bad = input(); new Uint32Array(bad.reactivePlan.frameBytes.buffer)[word] = value;
    assert.throws(() => snapshot(bad, view()), /packet\/view/);
  }
  for (const mutation of [s => { s.reactivePlan.frameBytes = new Uint8Array(31); },
    s => { s.reactivePlan.frameBytes = new Uint32Array(8); }, s => { s.reactivePlan.tileBytes = new Uint32Array(5); },
    s => { s.reactivePlan.tileBytes = [1, 0, 1, 0]; }]) {
    const bad = input(); mutation(bad); assert.throws(() => snapshot(bad, view()), /packets/);
  }
  const source = input(), backing = new Uint8Array(40); backing.set(source.reactivePlan.frameBytes, 3);
  source.reactivePlan.frameBytes = backing.subarray(3, 35);
  assert.equal(new Uint32Array(snapshot(source, view()).reactivePlan.frameBytes.buffer)[2], 13);
});

test('regular ArrayBuffer contract rejects actual shared storage without requiring a SAB global', () => {
  if (typeof SharedArrayBuffer === 'function') {
    for (const field of ['frameBytes', 'tileBytes']) {
      const bad = input(); bad.reactivePlan[field] = field === 'frameBytes'
        ? new Uint8Array(new SharedArrayBuffer(32)) : new Uint32Array(new SharedArrayBuffer(16));
      assert.throws(() => snapshot(bad, view()), /packets/);
    }
  }
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'SharedArrayBuffer');
  try { Object.defineProperty(globalThis, 'SharedArrayBuffer', { value: undefined, configurable: true, writable: true });
    assert.equal(snapshot(input(), view()).frame.generation, 3);
  } finally { if (descriptor) Object.defineProperty(globalThis, 'SharedArrayBuffer', descriptor); else delete globalThis.SharedArrayBuffer; }
});

test('falsy/null/array fields and invalid view bounds reject explicitly', () => {
  for (const value of [null, false, 0, '', [], undefined]) {
    assert.throws(() => snapshot(value, view())); assert.throws(() => snapshot(input(), value));
    for (const key of ['pose', 'frame', 'sequence', 'reactivePlan', 'staticWorld', 'spheres']) {
      if ((key === 'staticWorld' || key === 'spheres') && value === false) continue;
      const bad = input(); bad[key] = value; assert.throws(() => snapshot(bad, view()), key);
    }
  }
  for (const size of [{ width: 0, height: 1 }, { width: 16385, height: 1 }, { width: 4096, height: 4096 },
    { width: '13', height: 9 }, { width: 13, height: 9, extra: 1 }, { width: 13 }]) assert.throws(() => snapshot(input(), size));
  const bad = input(); delete bad.spheres; assert.throws(() => snapshot(bad, view()));
});
