import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGlobalRelief, createPlanetReliefStream, createPlanetCameraRelief } from '../engine/terrain/planet-relief-stream.mjs';
import { createReliefCameraResidency } from '../engine/terrain/relief-camera-residency.mjs';
import { packFineParentDomainRelief } from '../engine/terrain/fine-parent-representation.mjs';
import { hasFineParentTraceHint } from '../engine/terrain/fine-parent-trace-admission.mjs';
import { encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { fineReliefPlan } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { ETOPO60_PACK } from '../engine/terrain/etopo-source.mjs';

const radius = 6371000, tick = () => new Promise(resolve => setImmediate(resolve));
const globalBytes = encodeGlobalRelief(2160, 1080, new Float32Array(2160 * 1080).fill(100));
const globalSha = '28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b';
const tiles = new Map(), entries = {};
for (const lon of [9.5, 14.5]) for (const { x, y } of fineReliefPlan(46.5, lon).tiles) {
  const file = `${x}/${y}.airtile`;
  const bytes = encodeReliefTile({ x, y, northPole: 100, southPole: 100,
    values: new Float32Array(TILE_SIZE ** 2).fill(300) });
  tiles.set(file, bytes);
  entries[`relief60/${x}/${y}`] = { file, bytes: bytes.byteLength, sha256: '0'.repeat(64) };
}
const manifest = new Uint8Array(ETOPO60_PACK.manifestBytes).fill(32);
manifest.set(new TextEncoder().encode(JSON.stringify({ tiles: entries })));
// Deterministic IO/hash ports exercise production loaders, not asset integrity.
const crypto = { subtle: { async digest(_algorithm, bytes) {
  const sha = bytes.byteLength === globalBytes.byteLength ? globalSha
    : bytes.byteLength === manifest.byteLength ? ETOPO60_PACK.manifestSha256 : '0'.repeat(64);
  return Uint8Array.from(sha.match(/../g), value => parseInt(value, 16)).buffer;
} } };
async function fetch(url) {
  if (url.endsWith('/relief-10min.airdem')) return new Response(globalBytes);
  if (url.endsWith('/manifest.json')) return new Response(manifest);
  const file = url.split('/tiles-60s/')[1];
  assert.ok(tiles.has(file), `Unexpected asset ${url}`);
  return new Response(tiles.get(file));
}
const io = { radius, fetch, crypto }, detail = { lat: 46.5, lon: 9.5 };

test('base/global loading is canonical by default and opt-in changes only render packet', async () => {
  for (const selectedDetail of [undefined, detail]) {
    const plain = await loadGlobalRelief({ ...io, detail: selectedDetail });
    const enabled = await loadGlobalRelief({ ...io, detail: selectedDetail, fineParentDomain: true });
    assert.deepEqual(plain.packet, plain.relief.gpuPacket(radius));
    assert.deepEqual(enabled.relief.gpuPacket(radius), plain.packet);
    assert.deepEqual(enabled.packet, packFineParentDomainRelief(enabled.relief, { radius, enabled: true }));
    assert.equal(hasFineParentTraceHint(enabled.packet), !!selectedDetail);
    assert.equal(enabled.relief.sampleHeight(46.5, 9.5), plain.relief.sampleHeight(46.5, 9.5));
  }
  for (const fineParentDomain of [null, 1, 'true']) {
    await assert.rejects(loadGlobalRelief({ fineParentDomain, fetch() { assert.fail('Policy must reject before IO'); } }), TypeError);
  }
});

test('camera pack callback is called once per loaded candidate; async GPU publication and exact primary restore survive', async () => {
  const initial = await loadGlobalRelief({ ...io, detail, fineParentDomain: true });
  const next = await loadGlobalRelief({ ...io, detail: { ...detail, lon: 14.5 } });
  const calls = [];
  const owner = createReliefCameraResidency({ initial, radius, protectPrimary: false,
    load: async () => next.relief, packGpu(field, options) {
      calls.push([field, options]); return packFineParentDomainRelief(field, { ...options, enabled: true });
    } });
  const before = owner.viewSurface();
  owner.request({ primary: initial, lat: 46.5, lon: 14.5 }); await tick();
  assert.equal(calls.length, 1); assert.equal(calls[0][0], next.relief);
  assert.deepEqual(calls[0][1], { radius }); assert.equal(owner.viewSurface(), before);
  let resolve, commits = 0, disposals = 0, installed;
  assert.equal(owner.publish(packet => {
    installed = packet;
    return new Promise(done => { resolve = done; });
  }), false);
  resolve({ commit() { commits++; }, dispose() { disposals++; } }); await owner.whenIdle();
  assert.equal(commits, 0); assert.equal(owner.viewSurface(), before);
  assert.equal(owner.publish(() => assert.fail('Must reuse prepared transaction')), true);
  assert.equal(commits, 1); assert.equal(disposals, 1); assert.equal(calls.length, 1);
  assert.equal(owner.viewSurface().relief, next.relief); assert.equal(owner.viewSurface().packet, installed);
  assert.equal(hasFineParentTraceHint(installed), true);
  owner.request({ primary: initial, ...detail });
  assert.equal(owner.publish(packet => ({ commit() { assert.equal(packet, initial.packet); }, dispose() {} })), true);
  assert.equal(calls.length, 1); assert.equal(owner.viewSurface().packet, initial.packet);
  owner.dispose();
});

test('failed/invalid camera pack never prepares or publishes and can explicitly retry', async () => {
  const initial = await loadGlobalRelief({ ...io, detail });
  const next = await loadGlobalRelief({ ...io, detail: { ...detail, lon: 14.5 } });
  for (const result of [() => { throw Error('pack failed'); }, () => null, () => Promise.resolve(next.packet)]) {
    let fail = true, calls = 0;
    const owner = createReliefCameraResidency({ initial, radius, protectPrimary: false,
      load: async () => next.relief, packGpu() { calls++; return fail ? result() : next.packet; } });
    const before = owner.viewSurface(), request = { primary: initial, lat: 46.5, lon: 14.5 };
    owner.request(request); await tick();
    assert.match(owner.stats().error, /pack/); assert.equal(owner.viewSurface(), before);
    assert.equal(owner.publish(() => assert.fail('Failed pack reached GPU')), false);
    assert.equal(owner.request(request), 'failed'); assert.equal(calls, 1);
    fail = false; owner.retry(); owner.request(request); await tick();
    assert.equal(owner.publish(() => ({ commit() {}, dispose() {} })), true); assert.equal(calls, 2);
    owner.dispose();
  }
  for (const packGpu of [null, 1, {}]) assert.throws(() => createReliefCameraResidency({ initial, radius, packGpu }), TypeError);
});

test('camera callback packs the protected composition and GPU failure preserves the published surface', async () => {
  const initial = await loadGlobalRelief({ ...io, detail });
  const next = await loadGlobalRelief({ ...io, detail: { ...detail, lon: 14.5 } });
  let packed, rollbacks = 0, disposals = 0;
  const owner = createReliefCameraResidency({ initial, radius, load: async () => next.relief,
    packGpu(field, options) { packed = field; return packFineParentDomainRelief(field, { ...options, enabled: true }); } });
  const before = owner.viewSurface();
  owner.request({ primary: initial, lat: 46.5, lon: 14.5 }); await tick();
  assert.notEqual(packed, initial.relief); assert.notEqual(packed, next.relief);
  assert.equal(packed.gpuPacket(radius)[0], 2, 'protected dual fine remains canonical');
  assert.equal(owner.publish(packet => ({
    commit() { assert.equal(packet[0], 2); throw Error('GPU rejected'); },
    rollback() { rollbacks++; }, dispose() { disposals++; },
  })), false);
  assert.equal(owner.viewSurface(), before); assert.equal(rollbacks, 1); assert.equal(disposals, 1);
  owner.dispose();
});

function actorStream(initialPayload, fineParentDomain) {
  const counts = { mesh: 0, streams: 0, retired: 0 }, patch = { grid: { halfExtent: 32, spacing: 8 }, queryWorld: () => true };
  const initial = { payload: initialPayload, patch, stream: { dispose() { counts.retired++; } } };
  const apis = { EngineTerrainHeightGrid: {
    async createGeographicPatchAsync() { counts.mesh++; return { mesh: {} }; },
    encodeMeshBinary: () => new Uint8Array(4),
  }, EngineTerrainRegionalStream: { buildManifest: () => ({}) },
  EngineTerrainRuntimePatch: { load: () => patch } };
  const owner = createPlanetReliefStream({ apis, initial, body: { radius }, fetch, crypto, fineParentDomain,
    async createTerrainStream() { counts.streams++; return { dispose() {} }; } });
  return { owner, counts, initial };
}

test('actor stream packs opt-in candidate before transaction publication; default bytes unchanged', async () => {
  const payload = await loadGlobalRelief({ ...io, detail });
  for (const fineParentDomain of [false, true]) {
    const { owner, counts, initial } = actorStream(payload, fineParentDomain);
    owner.request({ lat: 46.5, lon: 14.5 }); await tick(); await tick();
    assert.equal(owner.stats().error, null); assert.equal(counts.retired, 0);
    let published;
    assert.equal(owner.publish({ physicsArgs: { terrainPatch: initial.patch }, requiredPoints: [], renderOrigin: {},
      validatePatch() {}, adapter: { prepareTerrainPatch: () => ({ commit() {}, dispose() {} }) },
      prepareGpu(packet) { assert.equal(hasFineParentTraceHint(packet), fineParentDomain); return { commit() {}, dispose() {} }; },
      onPublish(value) { published = value; } }), true);
    assert.deepEqual(published.payload.packet, packFineParentDomainRelief(published.payload.relief, { radius, enabled: fineParentDomain }));
    assert.equal(counts.retired, 1); assert.equal(counts.streams, 1);
    owner.dispose();
  }
});

test('actor pack failure precedes mesh/stream allocation and retains live generation', async () => {
  const payload = await loadGlobalRelief({ ...io, detail });
  const unowned = { gpuPacket: () => payload.packet, sampleHeight: () => 300 };
  const { owner, counts } = actorStream({ ...payload, overview: unowned }, true);
  owner.request({ lat: 90, lon: 0 }); await tick();
  assert.match(owner.stats().error, /did not supply/);
  assert.equal(owner.stats().readyKey, null); assert.equal(counts.mesh, 0); assert.equal(counts.streams, 0);
  assert.equal(counts.retired, 0); assert.equal(owner.publish({}), false); owner.dispose();
});

test('planet camera wrapper opts in publication without changing the physical field', async () => {
  const initial = await loadGlobalRelief({ ...io });
  for (const fineParentDomain of [false, true]) {
    const owner = createPlanetCameraRelief({ ...io, initial, protectPrimary: false, fineParentDomain });
    owner.request({ primary: initial, ...detail }); await tick(); await tick();
    assert.equal(owner.stats().error, null);
    assert.equal(owner.publish(packet => ({ commit() { assert.equal(hasFineParentTraceHint(packet), fineParentDomain); }, dispose() {} })), true);
    assert.equal(hasFineParentTraceHint(owner.viewSurface().relief.gpuPacket(radius)), false);
    owner.dispose();
  }
  assert.throws(() => createPlanetCameraRelief({ ...io, initial, fineParentDomain: 1 }), TypeError);
});
