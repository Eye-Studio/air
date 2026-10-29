import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { window: {}, Float32Array, Float64Array };
vm.createContext(context);
vm.runInContext(readFileSync(new URL('../engine/terrain/gpu-packet.js', import.meta.url), 'utf8'), context);
const api = context.window.EngineTerrainGpuPacket;
const origin = (x = 0, y = 0, z = 0) => ({ x, y, z });
const fail = () => { throw new Error('write failed'); };

function patch(x = 0) {
  return {
    grid: { cells: 1, spacing: 1, minX: 0, maxX: 1, minZ: 0, maxZ: 1 },
    mesh: { positions: new Float64Array([0, 1, 0, 1, 2, 0, 0, 3, 1, 1, 4, 1]) },
    frame: { origin: origin(x), east: origin(1), up: origin(0, 1), south: origin(0, 0, 1) },
    body: { center: origin(), radius: 6371000 },
    verticalDatum: { input: 'test', application: 'test' },
  };
}

function recorder() {
  const writes = [];
  return { writes, write: (data, offset = 0) => writes.push({ data: data.slice(), offset }) };
}

function changed(state, update) {
  const before = state.getContentVersion();
  update();
  const after = state.getContentVersion();
  assert.notEqual(after, before);
  assert.equal(Object.isFrozen(after), true);
  return after;
}

test('single: full packet, identical headers, rebases and f32 rounding preserve write/stats policy', () => {
  const state = api.createUploadState(), p = patch(), r = recorder();
  const first = changed(state, () => state.update(p, origin(), 0, r.write));
  assert.deepEqual(r.writes[0].data, api.pack(p, origin()));
  state.update(p, origin(), 0, r.write);
  assert.equal(state.getContentVersion(), first);
  assert.equal(r.writes[1].data.length, api.HEADER_FLOATS);
  const rebased = changed(state, () => state.update(p, origin(1, 2, 3), 0, r.write));
  assert.deepEqual(r.writes.at(-1).data, api.pack(p, origin(1, 2, 3)).slice(0, api.HEADER_FLOATS));
  state.update(p, origin(1 + 1e-9, 2, 3), 0, r.write);
  assert.equal(state.getContentVersion(), rebased);
  state.update(p, origin(1, 2, 3), 0, r.write);
  assert.equal(state.getContentVersion(), rebased);
  assert.deepEqual({ ...state.stats() }, {
    fullUploads: 1, headerUploads: 4, bytes: (36 + 4 * 32) * 4,
  });
});

test('single: signed-zero header bits invalidate in both directions', () => {
  const state = api.createUploadState(), p = patch(-0), r = recorder();
  state.update(p, origin(-0), 0, r.write);
  assert.equal(Object.is(r.writes.at(-1).data[api.HDR_ORIGIN_X], 0), true);
  const negative = changed(state, () => state.update(p, origin(0), 0, r.write));
  assert.equal(new Uint32Array(r.writes.at(-1).data.buffer)[api.HDR_ORIGIN_X], 0x80000000);
  state.update(p, origin(0), 0, r.write);
  assert.equal(state.getContentVersion(), negative);
  changed(state, () => state.update(p, origin(-0), 0, r.write));
});

test('single: immutable replacements/revisions and enable/disable transitions invalidate', () => {
  const state = api.createUploadState(), r = recorder();
  let p = patch();
  state.update(p, origin(), 0, r.write);
  changed(state, () => state.update(p = patch(), origin(), 0, r.write));
  changed(state, () => state.update(p, origin(), 1, r.write));
  const disabled = changed(state, () => state.update(null, undefined, 1, r.write));
  assert.deepEqual(r.writes.at(-1).data, api.packDisabled());
  state.update(undefined, undefined, 1, r.write);
  assert.equal(state.getContentVersion(), disabled);
  changed(state, () => state.update(p, origin(), 1, r.write));
  assert.deepEqual({ ...state.stats() }, { fullUploads: 5, headerUploads: 1, bytes: (4 * 36 + 2 * 32) * 4 });
});

test('single: failed first/full/header writes publish nothing and retry correctly', () => {
  const state = api.createUploadState(), p = patch(), r = recorder();
  const initial = state.getContentVersion();
  assert.throws(() => state.update(p, origin(), 0, fail), /write failed/);
  assert.equal(state.getContentVersion(), initial);
  assert.deepEqual({ ...state.stats() }, { fullUploads: 0, headerUploads: 0, bytes: 0 });
  const first = changed(state, () => state.update(p, origin(), 0, r.write));
  const before = { ...state.stats() };
  assert.throws(() => state.update(p, origin(8), 0, fail), /write failed/);
  assert.equal(state.getContentVersion(), first);
  assert.deepEqual({ ...state.stats() }, before);
  state.update(p, origin(), 0, r.write);
  assert.equal(state.getContentVersion(), first);
  const rebased = changed(state, () => state.update(p, origin(8), 0, r.write));
  assert.throws(() => state.update(p, origin(8), 1, fail), /write failed/);
  assert.equal(state.getContentVersion(), rebased);
  changed(state, () => state.update(p, origin(8), 1, r.write));
  assert.equal(r.writes.at(-1).data.length, 36);
  const last = state.getContentVersion();
  assert.throws(() => state.update(null, undefined, 1, fail), /write failed/);
  assert.equal(state.getContentVersion(), last);
  changed(state, () => state.update(null, undefined, 1, r.write));
});

test('collection: real atlas headers, unchanged writes, independent child changes and f32 rounding', () => {
  const state = api.createCollectionUploadState(), a = patch(2 ** 26), b = patch(), r = recorder();
  const patches = [a, b];
  const first = changed(state, () => state.update(patches, origin(), 0, r.write));
  const packet = api.packCollection(patches, origin());
  assert.deepEqual(r.writes[0].data, packet);
  state.update([a, b], origin(), 0, r.write);
  assert.equal(state.getContentVersion(), first);
  assert.deepEqual(r.writes.slice(1).map(w => w.offset), [packet[8] * 4, packet[9] * 4]);
  const second = changed(state, () => state.update(patches, origin(1), 0, r.write));
  assert.equal(r.writes.at(-2).data[api.HDR_ORIGIN_X], packet[packet[8] + api.HDR_ORIGIN_X]);
  assert.equal(r.writes.at(-1).data[api.HDR_ORIGIN_X], -1);
  state.update(patches, origin(1 + 1e-9), 0, r.write);
  assert.equal(state.getContentVersion(), second);
  const packed = api.packCollection(patches, origin(1));
  for (const w of r.writes.slice(-2)) {
    assert.deepEqual(w.data, packed.slice(w.offset / 4, w.offset / 4 + 32));
  }
  assert.deepEqual({ ...state.stats() }, { fullUploads: 1, headerUploads: 6, bytes: (104 + 6 * 32) * 4 });
});

test('collection: reorder, membership, revision, single and disabled transitions invalidate', () => {
  const state = api.createCollectionUploadState(), a = patch(), b = patch(10), r = recorder();
  for (const [patches, revision] of [[[a, b], 0], [[b, a], 0], [[a], 0], [[a], 1], [[], 1]]) {
    changed(state, () => state.update(patches, origin(), revision, r.write));
    assert.deepEqual(r.writes.at(-1).data, patches.length ? api.packCollection(patches, origin()) : api.packDisabled());
  }
  const disabled = state.getContentVersion(), count = r.writes.length;
  state.update([], origin(100), 1, r.write);
  assert.equal(state.getContentVersion(), disabled);
  assert.equal(r.writes.length, count);
  changed(state, () => state.update([a], origin(), 1, r.write));
  const single = state.getContentVersion();
  state.update([a], origin(), 1, r.write);
  assert.equal(state.getContentVersion(), single);
  assert.equal(r.writes.at(-1).offset, 0);
  assert.equal(r.writes.at(-1).data.length, 32);
  changed(state, () => state.update([patch()], origin(), 1, r.write));
});

test('collection: failed initial/replacement/disabled writes preserve publication and retry', () => {
  const state = api.createCollectionUploadState(), a = patch(), b = patch(10), r = recorder();
  const initial = state.getContentVersion();
  assert.throws(() => state.update([a, b], origin(), 0, fail), /write failed/);
  assert.equal(state.getContentVersion(), initial);
  assert.deepEqual({ ...state.stats() }, { fullUploads: 0, headerUploads: 0, bytes: 0 });
  changed(state, () => state.update([a, b], origin(), 0, r.write));
  for (const [patches, revision] of [[[b, a], 0], [[b, a], 1], [[], 1]]) {
    const before = state.getContentVersion(), stats = { ...state.stats() };
    assert.throws(() => state.update(patches, origin(), revision, fail), /write failed/);
    assert.equal(state.getContentVersion(), before);
    assert.deepEqual({ ...state.stats() }, stats);
    changed(state, () => state.update(patches, origin(), revision, r.write));
  }
});

test('collection: header failures publish only accepted child changes, including partial retries', () => {
  const state = api.createCollectionUploadState(), patches = [patch(), patch(10)], r = recorder();
  state.update(patches, origin(), 0, r.write);
  const first = state.getContentVersion(), stats = { ...state.stats() };
  assert.throws(() => state.update(patches, origin(1), 0, fail), /write failed/);
  assert.equal(state.getContentVersion(), first);
  assert.deepEqual({ ...state.stats() }, stats);
  let calls = 0;
  assert.throws(() => state.update(patches, origin(1), 0, (data, offset) => {
    if (++calls === 2) fail();
    r.write(data, offset);
  }), /write failed/);
  assert.notEqual(state.getContentVersion(), first);
  assert.equal(state.stats().headerUploads, 1);
  const partial = state.getContentVersion();
  calls = 0;
  assert.throws(() => state.update(patches, origin(1), 0, (data, offset) => {
    if (++calls === 2) fail();
    r.write(data, offset);
  }), /write failed/);
  assert.equal(state.getContentVersion(), partial);
  const complete = changed(state, () => state.update(patches, origin(1), 0, r.write));
  state.update(patches, origin(1), 0, r.write);
  assert.equal(state.getContentVersion(), complete);
  assert.equal(state.stats().headerUploads, 6);
});

test('collection: signed-zero child changes propagate without packet mirrors', () => {
  const state = api.createCollectionUploadState(), patches = [patch(-0), patch(10)], r = recorder();
  state.update(patches, origin(-0), 0, r.write);
  const negative = changed(state, () => state.update(patches, origin(0), 0, r.write));
  assert.equal(Object.is(r.writes.at(-2).data[api.HDR_ORIGIN_X], -0), true);
  state.update(patches, origin(0), 0, r.write);
  assert.equal(state.getContentVersion(), negative);
  changed(state, () => state.update(patches, origin(-0), 0, r.write));
});
