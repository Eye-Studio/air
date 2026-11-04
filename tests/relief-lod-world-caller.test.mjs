import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief, fineReliefPlan, FINE_SIZE } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';
import { createFineReliefRenderLod } from '../engine/terrain/fine-relief-render-lod.mjs';
import { prepareReliefLodWorldCaller } from '../engine/terrain/relief-lod-world-caller.mjs';

const R = 6371000;
let prepared;
async function data() {
  return prepared ??= (async () => {
    const base = decodeGlobalRelief(encodeGlobalRelief(2160, 1080, new Float32Array(2160 * 1080)));
    const plan = fineReliefPlan(46.5, 9.5);
    const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
      values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, n) => {
        const gx = x * 300 + n % TILE_SIZE - 1, gy = y * 300 + Math.floor(n / TILE_SIZE) - 1;
        return 100 + 12 * Math.sin(gx / 3) + 9 * Math.cos(gy / 5);
      }) }));
    const canonical = createFineRelief(base, tiles, { ...plan, radius: R }), packet = canonical.gpuPacket(R);
    const encoded = await createReliefLodAsset({ width: FINE_SIZE, height: FINE_SIZE, heights: packet.slice(packet[9]) }, { levelIndex: 5 });
    const asset = await decodeReliefLodAsset(encoded.bytes, encoded);
    return { canonical, packet, asset, render: await createFineReliefRenderLod(canonical, asset) };
  })();
}
async function fixture({ lat = 46.5, lon = 9.5, height = 50000, capture = true, alterPacket } = {}) {
  const terrain = await data();
  const scope = { window: { EngineTerrainGpuPacket: { CAPACITY_BYTES: 64, pack() {}, packDisabled: () => new Float32Array(16), createUploadState: () => ({}) },
    EngineWaterGpuPacket: { CAPACITY_BYTES: 128, pack() {}, packDisabled: () => new Float32Array(32) } }, Float32Array,
    GPUBufferUsage: { STORAGE: 1, COPY_DST: 2 } };
  for (const file of ['rhi/webgpu-scene-buffers.js', 'engine/terrain/relief-world-frame.js']) {
    vm.runInNewContext(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), scope);
  }
  const sceneBuffers = scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers({
    createBuffer: options => ({ ...options, destroy() {} }), queue: { writeBuffer() {} },
  }, { maxSpheres: 1, globalRelief: true, reliefSourceCapture: capture });
  const packet = terrain.packet.slice(); alterPacket?.(packet); sceneBuffers.uploadGlobalRelief(packet);
  let previous, combined;
  const owner = scope.window.EngineReliefWorldFrame.createOwner({ getSourceState() {
    const state = sceneBuffers.getGlobalReliefState();
    if (previous !== state) { previous = state; combined = Object.freeze({ ...state, dataState: state, shaderRevision: 0 }); }
    return combined;
  } });
  const a = lat * Math.PI / 180, b = lon * Math.PI / 180;
  const up = [Math.cos(a) * Math.sin(b), Math.sin(a), Math.cos(a) * Math.cos(b)];
  const xyz = v => ({ x: v[0], y: v[1], z: v[2] });
  const cpu = { camera: xyz([0, 0, 0]), bodyCenter: xyz(up.map(v => -v * (R + height))),
    radius: R, cameraHeight: height, renderOrigin: xyz([0, 0, 0]) };
  const packed = { ...cpu, bodyCenter: xyz(up.map(v => Math.fround(-v * (R + height)))), cameraHeight: Math.fround(height) };
  owner.beginFrame(); owner.publish(owner.prepare({ slot: 0, cpu, packed })); owner.submit();
  const record = owner.get(0); assert.ok(record);
  const ray = speed => ({ origin: xyz([0, 0, 0]), direction: xyz(up.map(v => -v * speed)),
    originErrorM: 0, directionError: 0, parameterError: 0, minT: 0, maxT: 100000, competingMaxT: 100000 });
  return { ...terrain, sceneBuffers, owner, record, ray, height, lat, lon,
    root: speed => (height - terrain.canonical.sampleHeight(lat, lon)) / speed };
}

test('published canonical bytes own the selected LOD caller; near roots still use canonical fallback', async () => {
  const f = await fixture(); let fallbackCalls = 0;
  const expected = f.root(2);
  const caller = await prepareReliefLodWorldCaller({ ...f, canonicalFallback(domain) {
    fallbackCalls++; assert.ok(domain.minT <= expected, 'cannot skip the canonical first root');
    assert.equal(domain.maxT, 100000); return expected;
  } });
  const value = caller.trace(f.ray(2));
  assert.equal(value.value, expected); assert.equal(fallbackCalls, 1);
  assert.ok(value.advances > 0 && value.resumeT > 0 && value.resumeT < expected);
  assert.equal(value.kind, 'canonical-result'); assert.equal(value.runtimeAdmitted, false);
  assert.equal(value.gpuErrorCertified, false); assert.equal(value.sourceState, f.record.sourceState);
  assert.ok(caller.canonicalErrorM >= f.asset.errorBoundM && caller.canonicalErrorM > 0);
});

test('multiple actual geographic ray domains retain the canonical first root and explicit nonunit units', async () => {
  for (const [lat, lon, speed] of [[46.2, 9.2, .5], [47.1, 9.9, 1], [45.5, 8.5, 3]]) {
    const f = await fixture({ lat, lon }), expected = f.root(speed);
    const caller = await prepareReliefLodWorldCaller({ ...f, canonicalFallback(domain) {
      assert.ok(domain.minT <= expected); assert.ok(expected <= domain.maxT); return expected;
    } });
    assert.equal(caller.trace(f.ray(speed)).value, expected);
  }
});

test('competition and work caps always go to canonical callback, never invent a LOD miss', async () => {
  const f = await fixture(), observed = [];
  const caller = await prepareReliefLodWorldCaller({ ...f, canonicalFallback(domain) { observed.push(domain); return -1; } });
  const first = caller.trace({ ...f.ray(1), competingMaxT: 2000 });
  assert.equal(first.value, -1); assert.equal(observed[0].maxT, 2000);
  assert.ok(observed[0].minT <= 2000);
  const second = caller.trace({ ...f.ray(1), maxSteps: 1 });
  assert.equal(second.reason, 'work-budget'); assert.ok(second.advances <= 1);
  assert.equal(observed.length, 2);
});

test('missing upstream errors do not advance; invalid caps and invalid callback results reject', async () => {
  const f = await fixture(); let calls = 0;
  const caller = await prepareReliefLodWorldCaller({ ...f, canonicalFallback(domain) { calls++; assert.equal(domain.minT, 0); return -1; } });
  assert.equal(caller.trace({ ...f.ray(1), parameterError: undefined }).advances, 0);
  assert.equal(calls, 1);
  for (const extra of [{ competingMaxT: undefined }, { minT: -1 }, { maxSteps: 0 }, { maxSteps: 257 }]) {
    assert.throws(() => caller.trace({ ...f.ray(1), ...extra }), /domain/);
  }
  for (const extra of [{ origin: undefined }, { direction: { x: 0, y: 0, z: 0 } }, { direction: { x: NaN, y: 1, z: 0 } }]) {
    assert.throws(() => caller.trace({ ...f.ray(1), maxT: 0, competingMaxT: 0, ...extra }), /geometry/);
  }
  const singleton = caller.trace({ ...f.ray(1), maxT: 0, competingMaxT: 0, parameterError: undefined });
  assert.equal(singleton.reason, 'explicit-ray-input-errors-required');
  assert.equal(singleton.queries, 1);
  const invalid = await prepareReliefLodWorldCaller({ ...f, canonicalFallback: () => Infinity });
  assert.throws(() => invalid.trace({ ...f.ray(1), maxT: 0, competingMaxT: 0 }), /fallback/);
});

test('uncaptured and wrong published generations cannot bind a selected LOD', async () => {
  const uncaptured = await fixture({ capture: false });
  await assert.rejects(prepareReliefLodWorldCaller({ ...uncaptured, canonicalFallback: () => -1 }), /source/);
  const wrong = await fixture({ alterPacket: p => { p[16] = 1; } });
  await assert.rejects(prepareReliefLodWorldCaller({ ...wrong, canonicalFallback: () => -1 }), /does not match/);
  await assert.rejects(prepareReliefLodWorldCaller({ ...wrong, render: { ...wrong.render }, canonicalFallback: () => -1 }), /Owned/);
});

test('republishing identical bytes invalidates caller and fallback cannot publish a new source mid-result', async () => {
  const f = await fixture();
  const caller = await prepareReliefLodWorldCaller({ ...f, canonicalFallback: () => -1 });
  f.sceneBuffers.uploadGlobalRelief(f.packet);
  assert.throws(() => caller.trace(f.ray(1)), /Stale/);
  const g = await fixture();
  const changing = await prepareReliefLodWorldCaller({ ...g, canonicalFallback() { g.sceneBuffers.uploadGlobalRelief(g.packet); return -1; } });
  assert.throws(() => changing.trace({ ...g.ray(1), maxT: 0, competingMaxT: 0 }), /changed/);
});
