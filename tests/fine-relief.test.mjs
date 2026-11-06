import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { fineReliefPlan, createFineRelief, FINE_SIZE, getOwnedFineReliefTraceSource } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, decodeReliefTile, reliefTileAt, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { loadGlobalRelief } from '../env/browser/global-relief.mjs';
import { composeReliefInterests } from '../engine/terrain/relief-interests.mjs';

const R = 6371000;
const parent = () => decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
function fixture(plan) {
  return plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
    values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, n) => {
      const gx = ((x * 300 + n % TILE_SIZE - 1) % 21600 + 21600) % 21600;
      const gy = y * 300 + Math.floor(n / TILE_SIZE) - 1;
      return 1500 + Math.sin(gx / 23) * 400 + Math.cos(gy / 17) * 300;
    }) }));
}

test('fine trace certificates require the exact owned field and physical radius', () => {
  const base = parent(), plan = fineReliefPlan(46.5, 9.5), bytes = fixture(plan);
  const field = createFineRelief(base, bytes, { ...plan, radius: R });
  const packet = field.gpuPacket(R), coarse = base.gpuPacket(R);
  const source = getOwnedFineReliefTraceSource(field, R);
  assert.deepEqual(source, { radius: R, x: plan.x, y: plan.y,
    coarseMinimum: coarse[4], coarseMaximum: coarse[5], coarseBound: coarse[6],
    minimum: packet[4], maximum: packet[5], bound: packet[6] });
  assert.ok(Object.isFrozen(source));
  assert.throws(() => { source.coarseBound = 0; }, TypeError);
  packet.fill(0);
  assert.equal(getOwnedFineReliefTraceSource(field, R), source);
  assert.equal(getOwnedFineReliefTraceSource({ ...field }, R), null);
  assert.equal(getOwnedFineReliefTraceSource(Object.create(field), R), null);
  assert.throws(() => getOwnedFineReliefTraceSource(field, R + 1), /radius changed/);
  const unowned = createFineRelief({ ...base }, bytes, { ...plan, radius: R });
  assert.equal(getOwnedFineReliefTraceSource(unowned, R), null);
  assert.equal(getOwnedFineReliefTraceSource(base, R), null);
  assert.deepEqual(unowned.gpuPacket(R).subarray(0, 4), field.gpuPacket(R).subarray(0, 4));
});

test('fine window is stable, bounded, wrapped and rejects invalid geography', () => {
  assert.deepEqual(fineReliefPlan(0, 180), fineReliefPlan(0, -180));
  assert.deepEqual(fineReliefPlan(20, 1), fineReliefPlan(20, 721));
  assert.equal(fineReliefPlan(90, 0), null);
  assert.equal(fineReliefPlan(-85, 0), null);
  for (const args of [[NaN, 0], [91, 0], [0, Infinity]]) assert.throws(() => fineReliefPlan(...args));
  assert.ok(Object.isFrozen(fineReliefPlan(46.5, 9.5).tiles[0]));
});

test('fine sampling equals original tiles in the core, preserves parent elsewhere and joins continuously', () => {
  for (const [lat, lon] of [[46.5, 9.5], [0, 179.5], [-70, -179]]) {
    const plan = fineReliefPlan(lat, lon), bytes = fixture(plan);
    const base = parent(), relief = createFineRelief(base, bytes, { ...plan, radius: R });
    const tile = reliefTileAt(lat, lon), index = plan.tiles.findIndex(t => t.x === tile.x && t.y === tile.y);
    assert.equal(relief.sampleHeight(lat, lon), decodeReliefTile(bytes[index]).sampleHeight(lat, lon));
    assert.equal(relief.sampleHeight(89, 25), 100);
    assert.equal(relief.sampleHeight(lat, lon + 360), relief.sampleHeight(lat, lon));
    const edgeLon = plan.x * 5 - 180, midLat = 85 - plan.y * 5;
    assert.equal(relief.sampleHeight(midLat, edgeLon), 100);
    assert.ok(Math.abs(relief.sampleHeight(midLat, edgeLon + 1e-6) - 100) < 1e-6);
    for (const d of [0, .01, .1, .25, .49, .5, 1, 5, 9.5, 9.99]) {
      const phi = midLat, lambda = edgeLon + d, step = 1e-5, rad = Math.PI / 180;
      const north = (relief.sampleHeight(phi + step, lambda) - relief.sampleHeight(phi - step, lambda)) / (2 * step * rad * R);
      const east = (relief.sampleHeight(phi, lambda + step) - relief.sampleHeight(phi, lambda - step)) / (2 * step * rad * R * Math.cos(phi * rad));
      assert.ok(Math.hypot(1, north, east) <= relief.gpuPacket(R)[6]);
    }
    const packet = relief.gpuPacket(R);
    assert.equal(packet.length, 16 + 128 + FINE_SIZE ** 2);
    assert.deepEqual(Array.from(packet.slice(9, 16)), [144, 602, plan.x, plan.y, .5, 10800, 0]);
    packet[144] = -9999;
    assert.notEqual(relief.gpuPacket(R)[144], -9999);
    assert.throws(() => relief.gpuPacket(R + 1), /radius/);
  }
});

test('fine producer rejects mismatched addresses and halo cracks', () => {
  const plan = fineReliefPlan(46.5, 9.5), bytes = fixture(plan);
  assert.throws(() => createFineRelief(parent(), bytes.toReversed(), { ...plan, radius: R }), /address/);
  new DataView(bytes[1].buffer).setFloat32(32, 3456, true);
  assert.throws(() => createFineRelief(parent(), bytes, { ...plan, radius: R }), /halo/);
});

test('ordinary RHI accepts bounded fine packets and rejects malformed uploads before writes', () => {
  const writes = [], disabled = new Float32Array(16);
  const scope = { window: {
    EngineTerrainGpuPacket: { CAPACITY_BYTES:64, pack() {}, packDisabled:()=>disabled, createUploadState:()=>({}) },
    EngineWaterGpuPacket: { CAPACITY_BYTES:128, pack() {}, packDisabled:()=>disabled },
  }, Float32Array, GPUBufferUsage:{STORAGE:1,COPY_DST:2} };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-scene-buffers.js',import.meta.url),'utf8'), scope);
  const device = {createBuffer: options=>({...options,destroy(){}}),queue:{writeBuffer:(...args)=>writes.push(args)}};
  const buffers = scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,{maxSpheres:1,globalRelief:true});
  const base = decodeGlobalRelief(readFileSync(new URL('../assets/world/terrain/global/relief-10min.airdem',import.meta.url)));
  const plan = fineReliefPlan(46.5,9.5), fine = createFineRelief(base,fixture(plan),{...plan,radius:R}).gpuPacket(R);
  buffers.uploadGlobalRelief(base.gpuPacket(R));
  buffers.uploadGlobalRelief(fine);
  const before = writes.length;
  for (const [index,value] of [[4,-12001],[5,10001],[6,10001],[9,17],[10,900],[11,72],[12,0],[13,1],[14,1080],[15,1],[100,NaN]]) {
    const invalid = fine.slice(); invalid[index]=value;
    assert.throws(()=>buffers.uploadGlobalRelief(invalid),/GPU packet/);
  }
  assert.equal(writes.length,before);
  assert.equal(buffers.globalReliefBuffer.size,fine.byteLength + (7 + FINE_SIZE ** 2 + 2 * (40 + 1025 ** 2)) * 4);
  const cameraPlan = fineReliefPlan(-32.6,-70);
  const dual = composeReliefInterests(base,
    createFineRelief(base,fixture(plan),{...plan,radius:R}),
    createFineRelief(base,fixture(cameraPlan),{...cameraPlan,radius:R}),{radius:R}).gpuPacket(R);
  buffers.uploadGlobalRelief(dual);
  const afterDual = writes.length, offset = dual[15];
  for (const [index,value] of [[0,3],[15,offset-1],[offset,offset],[offset+1,601],
    [offset+2,72],[offset+3,0],[offset+4,1],[offset+5,1080],[offset+6,0]]) {
    const invalid = dual.slice(); invalid[index]=value;
    assert.throws(()=>buffers.uploadGlobalRelief(invalid),/GPU packet/);
  }
  assert.equal(writes.length,afterDual);
  buffers.uploadGlobalRelief(base.gpuPacket(R));
  assert.equal(writes.length,afterDual+1,'return to overview disables stale tail');
  buffers.dispose();
});

const root = new URL('../assets/world/terrain/global/tiles-60s/', import.meta.url);
test('ordinary browser loader uses four verified actual60s tiles and the same CPU/GPU source',
  { skip: !existsSync(new URL('manifest.json', root)) && 'Permanent60s assets absent' }, async () => {
  for (const [lat, lon] of [[46.5, 9.5], [0, 179.99]]) {
    const requests = [];
    const options = { radius: R, detail: { lat, lon }, fetch: async url => {
      requests.push(url); return new Response(readFileSync(new URL(`..${url}`, import.meta.url)));
    } };
    const loaded = await loadGlobalRelief(options);
    assert.equal(requests.length, 6);
    assert.match(loaded.source, /60 arcsecond/);
    const address = reliefTileAt(lat, lon);
    const raw = decodeReliefTile(readFileSync(new URL(`${address.x}/${address.y}.airtile`, root)));
    assert.ok(Math.abs(loaded.relief.sampleHeight(lat, lon) - raw.sampleHeight(lat, lon)) < 1e-7);
    assert.equal(loaded.packet.length, 16 + 2160 * 1080 + 602 ** 2);
    assert.ok(loaded.packet[6] >= 1 && loaded.packet[6] < 10);
    await assert.rejects(loadGlobalRelief({ ...options, fetch: async url => url.endsWith('.airtile')
      ? new Response(new Uint8Array(364848)) : options.fetch(url) }), /integrity/);
  }
});
