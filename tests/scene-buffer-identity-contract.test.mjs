import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function fixture() {
  const writes = [], buffers = [];
  const packet = () => new Float32Array(32);
  const window = {
    EngineCharacterRayLod: {MAX_TRIS: 2, FLOATS_PER_TRI: 16},
    EngineTerrainGpuPacket: {CAPACITY_BYTES: 128, pack: packet, packDisabled: packet,
      createUploadState: () => ({update() {}, stats() {}})},
    EngineWaterGpuPacket: {CAPACITY_BYTES: 128, pack: packet, packDisabled: packet},
  };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8'),
    {window, Float32Array, Uint32Array, GPUBufferUsage: {STORAGE: 128, COPY_DST: 8}});
  const device = {createBuffer: descriptor => {
    const buffer = {...descriptor, destroyed: false, destroy() { this.destroyed = true; }};
    buffers.push(buffer); return buffer;
  }, queue: {writeBuffer(buffer, offset, data) {
    writes.push({buffer, offset, bytes: Buffer.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))});
  }}};
  const api = window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device, {maxSpheres: 1, maxBoxes: 1});
  writes.length = 0;
  return {api, writes, buffers};
}
const scene = id => ({sphereCount: 1, surfaceIds: [0xffffffff], centers: [1, 2, 3],
  prevCenters: [4, 5, 6], motionValid: true, radii: [1], colors: [1, 1, 1],
  refls: [0], roughs: [.5], emissions: [0], boxCount: 1, boxSurfaceIds: [0x80010001],
  boxMaterialIds: [id], boxCenters: [0, 0, 0], boxHalves: [1, 1, 1],
  boxAxes: [1, 0, 0, 0, 1, 0, 0, 0, 1], boxColors: [1, 1, 1], boxMaterials: [-4, .5, 2]});

test('actual browser culling compacts identities with primitives and reserves debug identity zero', () => {
  const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('  const centers = new Float32Array(MAX_SPHERES * 3);');
  const end = source.indexOf('  let lineLightOutIndex = 0;', start);
  assert.ok(start >= 0 && end > start);
  const v = (x, y = 0, z = 0) => ({x, y, z});
  const sphere = (x, surfaceId) => ({pos: v(x), surfaceId, radius: 1, color: {r: 1, g: 1, b: 1}, reflectivity: 0, roughness: .5});
  const box = (x, surfaceId, gpuMaterialId) => ({type: 'box', center: v(x), half: v(1, 1, 1),
    axisX: v(1), axisY: v(0, 1), axisZ: v(0, 0, 1), color: {r: 1, g: 1, b: 1},
    reflectivity: .25, roughness: .5, surfaceId, gpuMaterialId});
  const context = vm.createContext({Float32Array, MAX_SPHERES: 8, MAX_BOXES: 4, MAX_LINE_LIGHTS: 2,
    window: {EngineSceneLabRoom: {RENDER_DIST: 280}}, sceneMode: 'lab-room', renderOrigin: v(0),
    hidePlayerSphere: true, PLAYER_INDEX: 0, sphereMotionValid: false, enableReflections: true,
    spheres: [sphere(0, 17), sphere(100000, 19), sphere(3, 0xffffffff)],
    sceneObjects: [box(100000, 31, 47), box(3, 0x80010001, 0x7fc00001), box(5)],
    showCharacterLayer: true, playerCtrl: {getHitboxDebugState: () => ({center: v(0), radius: .5})}});
  vm.runInContext(`{${source.slice(start, end)} result = {outIndex, boxOutIndex, surfaceIds, boxSurfaceIds, boxMaterialIds};}`, context);
  assert.equal(context.result.outIndex, 2); assert.equal(context.result.boxOutIndex, 2);
  assert.deepEqual(Array.from(context.result.surfaceIds), [0xffffffff, 0]);
  assert.deepEqual(Array.from(context.result.boxSurfaceIds), [0x80010001, 0]);
  assert.deepEqual(Array.from(context.result.boxMaterialIds), [0x7fc00001, 0]);
  for (const key of ['surfaceIds', 'boxSurfaceIds', 'boxMaterialIds']) {
    const packet = source.slice(source.indexOf('  framePacket.render.scene = {'));
    assert.match(packet, new RegExp(`\\n    ${key},`));
  }
});

test('scene identities preserve all u32 bits, legacy floats, motion, and zero defaults', () => {
  const f = fixture();
  for (const id of [0, 0x1000001, 0x7fc00001, 0xff800000, 0xffffffff]) {
    f.writes.length = 0; f.api.setScene({}, scene(id));
    const box = f.writes.find(w => w.buffer === f.api.boxBuffer).bytes;
    const sphere = f.writes.find(w => w.buffer === f.api.sphereBuffer).bytes;
    assert.equal(box.readUInt32LE(92), id);
    assert.equal(box.readFloatLE(84) + box.readFloatLE(88) * 65536, 0x80010001);
    assert.equal(box.readFloatLE(80), 2); assert.equal(box.readFloatLE(60), -4);
    assert.equal(sphere.readFloatLE(40) + sphere.readFloatLE(44) * 65536, 0xffffffff);
    assert.deepEqual([12, 13, 14, 15].map(i => sphere.readFloatLE(i * 4)), [4, 5, 6, 1]);
  }
  const empty = scene(0); delete empty.surfaceIds; delete empty.boxSurfaceIds; delete empty.boxMaterialIds;
  f.writes.length = 0; f.api.setScene({}, empty);
  assert.equal(f.writes.find(w => w.buffer === f.api.boxBuffer).bytes.readUInt32LE(92), 0);
});

test('invalid primitive identities reject before uploads or frame mutations', () => {
  const f = fixture();
  for (const invalid of [null, [], [-1], [1.5], [NaN], [2 ** 32]]) {
    const frame = {sentinel: 17};
    assert.throws(() => f.api.setScene(frame, {...scene(0), boxMaterialIds: invalid}), /u32/);
    assert.deepEqual(frame, {sentinel: 17}); assert.equal(f.writes.length, 0);
  }
});

test('disabled wetness is immutable and GPU character refit admission remains available', () => {
  const f = fixture(), frame = {};
  assert.equal(f.api.wetnessBuffer.size, 16); assert.equal(f.api.wetnessBuffer.usage, 128);
  const plan = {triCount: 1, nodeCount: 1, triangleOffset: 8};
  f.api.setScene(frame, {sphereCount: 0}, plan);
  assert.equal(frame.characterCapsuleCount, -1);
  assert.equal(f.api.getCharacterShadowRefitOutput().outputBuffer, f.api.characterBuffer);
  assert.equal(f.writes.some(w => w.buffer === f.api.wetnessBuffer), false);
  f.api.dispose(); assert.ok(f.buffers.every(b => b.destroyed));
});

test('actual Pro scene descriptors bind wetness at 18 within the eight-storage budget', () => {
  const source = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
  const layoutStart = source.indexOf('  function sceneBindGroupLayoutEntries(');
  const layoutEnd = source.indexOf('  async function createWebGPUProRenderPipelines', layoutStart);
  const groupStart = source.indexOf('    function createSceneBindGroup(');
  const groupEnd = source.indexOf('    function createProBufferBindGroups(', groupStart);
  assert.ok(layoutStart >= 0 && layoutEnd > layoutStart && groupStart >= 0 && groupEnd > groupStart);
  const f = fixture(), context = vm.createContext({sceneBuffers: f.api,
    sceneTextures: new Proxy({}, {get: () => ({})}), sceneBindGroupLayout: {},
    device: {createBindGroup: descriptor => descriptor}});
  vm.runInContext(source.slice(layoutStart, layoutEnd) + source.slice(groupStart, groupEnd)
    + '\nresult = {layout: sceneBindGroupLayoutEntries(4), group: createSceneBindGroup({})};', context);
  const {layout, group} = context.result;
  assert.equal(layout.find(e => e.binding === 18).buffer.minBindingSize, 16);
  assert.equal(layout.find(e => e.binding === 18).buffer.type, 'read-only-storage');
  assert.equal(group.entries.find(e => e.binding === 18).resource.buffer, f.api.wetnessBuffer);
  const storage = layout.filter(e => e.buffer?.type.includes('storage')).length;
  assert.equal(storage, 7); assert.equal(storage + 1, 8, 'one shared transport buffer still fits');
});
