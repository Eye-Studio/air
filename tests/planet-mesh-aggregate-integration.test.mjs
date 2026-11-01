import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const uniformsSource = read('rhi/webgpu-uniforms.js');
const pipelinesSource = read('rhi/webgpu-pro-pipelines.js');
const rhiSource = read('rhi/webgpu.js');
function balanced(source, marker) {
  const start = source.indexOf(marker), open = marker.endsWith('{') ? start + marker.length - 1 : source.indexOf('{', start);
  assert.ok(start >= 0 && open > start);
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0); return source.slice(start, end);
}
function uniformFixture() {
  const scope = { window: {} }; vm.runInNewContext(uniformsSource, scope);
  const frame = Object.fromEntries(('time fov aperture focusDist showCrosshair enableShadows shadowMethod enableReflections '
    + 'enableSmartReflections reflectionBlurMethod enableReflectionShadows dofMode ambientMethod exposure enableAA frameAlpha '
    + 'reflectionMaxDist lightIntensity glowStrength sphereCount playerLightIntensity sunIntensity enableSun sunAngularRadius '
    + 'enableAtmosphere atmosphereDensity atmosphereThickness proceduralMipFiltering enableLensGhosts enableLensStreak').split(' ').map(k => [k, 0]));
  Object.assign(frame, { fov: 55, gravityBodyRadius: 6371000,
    lightColor: { r: 1, g: .5, b: .25 }, playerLightPos: { x: 1, y: 2, z: 3 },
    playerLightColor: { r: .25, g: .5, b: 1 }, sunDir: { x: 0, y: 1, z: 0 },
    atmosphereColor: { r: .1, g: .2, b: .3 } });
  const view = { resolutionWidth: 192, resolutionHeight: 144, eyeOffsetX: 0,
    camPos: { x: 1, y: 2, z: 6371010 }, bodyCenter: { x: 0, y: 0, z: 0 },
    camYaw: .1, camPitch: .2, cameraHeight: 10, coverageSampleIndex: 3,
    prevMotion: { camPos: { x: 4, y: 5, z: 6 }, fov: 50,
      forward: { x: 0, y: 0, z: 1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 },
      valid: 1, rayYSign: -1 } };
  const writes = [], options = { frame, view, uniformData: new Float32Array(124), buffer: {}, terrainTileUniform: [0, 0, 0, 0],
    viewCameraBasis: () => ({ forward: { x: 0, y: 0, z: 1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } }),
    device: { queue: { writeBuffer(buffer, offset, data) { writes.push({ buffer, offset, data: data.slice() }); } } } };
  return { write: scope.window.EngineWebGPUUniforms.writeWebGPUUniforms, options, writes };
}

test('actual uniform writer defaults to zero and changes only word123 without affecting motion XYZ', () => {
  const { write, options, writes } = uniformFixture(); write(options);
  const original = options.uniformData.slice();
  assert.equal(original.byteLength, 496); assert.ok(original.every(Number.isFinite));
  assert.equal(original[123], 0);
  write({ ...options, planetMeshHeader: 0 });
  assert.deepEqual(new Uint8Array(options.uniformData.buffer), new Uint8Array(original.buffer));
  write({ ...options, planetMeshHeader: 256 });
  assert.deepEqual(options.uniformData.subarray(0, 123), original.subarray(0, 123));
  assert.equal(options.uniformData[123], 256);
  assert.deepEqual(Array.from(options.uniformData.subarray(108, 123)),
    [4, 5, 6, 50, 0, 0, 1, 1, 1, 0, 0, -1, 0, 1, 0]);
  assert.equal(writes.length, 3);
  write({ ...options, planetMeshHeader: 2 ** 24 - 1 });
  assert.equal(options.uniformData[123], 2 ** 24 - 1);
});

test('invalid header pointers reject before modifying uniform data or writing GPU queue', () => {
  for (const planetMeshHeader of [-1, .5, 2 ** 24, Infinity, NaN, '64', true]) {
    const { write, options, writes } = uniformFixture(); options.uniformData.fill(77);
    assert.throws(() => write({ ...options, planetMeshHeader }), /header/);
    assert.ok(options.uniformData.every(v => v === 77)); assert.equal(writes.length, 0);
  }
});

test('actual bind-group third argument overrides only binding16, retaining seven scene storage bindings', () => {
  const sceneBuffers = Object.fromEntries(['sphereBuffer', 'boxBuffer', 'characterBuffer', 'lineLightBuffer',
    'terrainBuffer', 'waterBuffer', 'globalReliefBuffer'].map(name => [name, { name }]));
  const sceneTextures = Object.fromEntries(['sampler', 'groundTextureView', 'nightTextureView', 'terrainTextureView',
    'characterColorView', 'characterNormalView', 'characterMetallicView', 'characterRoughnessView',
    'labFloorView', 'labWallView', 'labCeilingView'].map(name => [name, { name }]));
  const context = { sceneBuffers, sceneTextures, sceneBindGroupLayout: {}, device: { createBindGroup: d => d } };
  vm.runInNewContext(balanced(pipelinesSource, 'function createSceneBindGroup(') + '\nthis.create=createSceneBindGroup;', context);
  const uniform = {}, terrain = {}, relief = {}, base = context.create(uniform), overridden = context.create(uniform, relief, terrain);
  assert.deepEqual(Array.from(base.entries, e => e.binding), Array.from({ length: 19 }, (_, i) => i));
  for (let i = 0; i < 19; i++) {
    const resource = overridden.entries[i].resource;
    if (i === 16) assert.equal(resource.buffer, terrain);
    else if (i === 18) assert.equal(resource.buffer, relief);
    else assert.equal(resource.buffer ?? resource, base.entries[i].resource.buffer ?? base.entries[i].resource);
  }
  assert.equal(base.entries[16].resource.buffer, sceneBuffers.terrainBuffer);
  assert.equal(base.entries[18].resource.buffer, sceneBuffers.globalReliefBuffer);
  const layoutContext = {};
  vm.runInNewContext(balanced(pipelinesSource, 'function sceneBindGroupLayoutEntries(')
    + '\nthis.entries=sceneBindGroupLayoutEntries(4);', layoutContext);
  const storage = Array.from(layoutContext.entries).filter(e => e.buffer?.type === 'read-only-storage');
  assert.deepEqual(storage.map(e => e.binding), [1, 6, 7, 12, 16, 17, 18]);
  assert.equal(storage.length, 7);
  assert.match(pipelinesSource, /binding: 0, visibility: COMPUTE, buffer: \{ type: key === 'read' \? 'read-only-storage' : 'storage' \}/);
  assert.equal(storage.length + 1, 8, 'scene seven plus continuation scratch one');
});

function wrapperFixture() {
  const commits = [], rollbacks = [], disposedTransactions = [], groups = [];
  const transaction = { buffer: {}, commit() { commits.push(1); }, rollback() { rollbacks.push(1); },
    dispose() { disposedTransactions.push(1); return Promise.resolve(); } };
  const context = { encoder: null, disposed: false, planetMeshAggregate: true,
    uniformBuffers: [{ eye: 0 }, { eye: 1 }, { eye: 2 }], proSceneBindGroups: [{ old: 0 }, { old: 1 }, { old: 2 }],
    checkOpen() {}, sceneBuffers: { globalReliefBuffer: {},
      preparePlanetMeshScene(scene, options) { context.prepared = { scene, options }; return transaction; } },
    proPipelines: { createSceneBindGroup(uniform, relief, terrain) { const group = { uniform, relief, terrain }; groups.push(group); return group; } } };
  vm.runInNewContext(balanced(rhiSource, 'function mutableRigidResources(') + '\nthis.mutableRigidResources=mutableRigidResources;', context);
  vm.runInNewContext('this.api=({' + balanced(rhiSource, 'async preparePlanetMeshScene(scene, { signal: preparationSignal } = {}) {') + '});', context);
  return { context, transaction, commits, rollbacks, disposedTransactions, groups };
}

test('extracted real RHI wrapper enforces idle guard, rebinds all three uniforms and checks stale commit/rollback', async () => {
  const g = wrapperFixture(), c = g.context, original = c.proSceneBindGroups;
  c.encoder = {};
  await assert.rejects(c.api.preparePlanetMeshScene({}), /idle renderer/);
  assert.equal(c.prepared, undefined);
  c.encoder = null;
  const tx = await c.api.preparePlanetMeshScene({ source: 1 });
  assert.equal(c.prepared.options.viewSlots, 3); assert.equal(g.groups.length, 3);
  for (let i = 0; i < 3; i++) {
    assert.equal(g.groups[i].uniform, c.uniformBuffers[i]);
    assert.equal(g.groups[i].terrain, g.transaction.buffer);
    assert.equal(g.groups[i].relief, c.sceneBuffers.globalReliefBuffer);
  }
  assert.equal(c.proSceneBindGroups, original, 'prepare does not publish');
  c.proSceneBindGroups = [];
  assert.throws(() => tx.commit(), /Stale planet mesh binding transaction/);
  assert.equal(g.commits.length, 0);
  c.proSceneBindGroups = original; tx.commit();
  const published = c.proSceneBindGroups; assert.equal(g.commits.length, 1);
  c.encoder = {}; assert.throws(() => tx.rollback(), /idle renderer/); c.encoder = null;
  c.proSceneBindGroups = [];
  assert.throws(() => tx.rollback(), /Stale planet mesh binding rollback/);
  assert.equal(g.rollbacks.length, 0);
  c.proSceneBindGroups = published; tx.rollback(); assert.equal(c.proSceneBindGroups, original);
  await tx.dispose(); assert.equal(g.disposedTransactions.length, 1);
  assert.throws(() => tx.commit(), /closed/);
});

test('extracted wrapper cleans failed rebinding and rejects disabled capability', async () => {
  const g = wrapperFixture(), c = g.context;
  c.planetMeshAggregate = false;
  await assert.rejects(c.api.preparePlanetMeshScene({}), /disabled/);
  assert.equal(c.prepared, undefined);
  c.planetMeshAggregate = true;
  c.proPipelines.createSceneBindGroup = () => { throw Error('injected bind failure'); };
  await assert.rejects(c.api.preparePlanetMeshScene({}), /injected bind failure/);
  assert.equal(g.disposedTransactions.length, 1);
});

test('full renderer source contract only: default header zero, per-view pointer and three uniform slots', () => {
  assert.match(rhiSource, /planetMeshAggregate = false/);
  assert.match(rhiSource, /uniformBuffers = Array\.from\(\{ length: 3 \}/);
  assert.ok(rhiSource.includes('planetMeshHeader: planetFrameAdmission ? planetFrameAdmission.header(viewSlot, view)'));
  assert.ok(rhiSource.includes(': planetMeshAggregate ? sceneBuffers.writePlanetMeshView(viewSlot, view.camPos, view.bodyCenter) : 0'));
  assert.match(read('shaders/webgpu/ray-header.js'), /prevCamUp: vec4f/);
  assert.match(read('shaders/webgpu/ray-motion.js'), /normalize\(u\.prevCamUp\.xyz\)/);
});

test('real mesh wrapper rejects pre-abort before allocation and late-abort before commit; rollback/disposal remain available', async () => {
  const g = wrapperFixture(), c = g.context, controller = new AbortController();
  controller.abort();
  await assert.rejects(c.api.preparePlanetMeshScene({}, { signal: controller.signal }), error => error.name === 'AbortError');
  assert.equal(c.prepared, undefined);
  const late = new AbortController(), original = c.proSceneBindGroups;
  const tx = await c.api.preparePlanetMeshScene({}, { signal: late.signal });
  late.abort();
  assert.throws(() => tx.commit(), error => error.name === 'AbortError');
  assert.equal(c.proSceneBindGroups, original);
  assert.equal(g.commits.length, 0);
  tx.rollback(); await tx.dispose();
  assert.equal(g.disposedTransactions.length, 1);
  const afterCommit = new AbortController();
  const committed = await c.api.preparePlanetMeshScene({}, { signal: afterCommit.signal });
  committed.commit(); afterCommit.abort(); committed.rollback();
  assert.equal(c.proSceneBindGroups, original);
  assert.equal(g.rollbacks.length, 1);
  await committed.dispose();
});

test('real CPU-only mesh invalidation remains available after scene abort but rejects an open encoder', () => {
  const controller = new AbortController(); controller.abort();
  let invalidations = 0;
  const context = { disposed: false, encoder: null,
    mutableRigidResources() { controller.signal.throwIfAborted(); },
    sceneBuffers: { invalidatePlanetMeshScene() { invalidations++; return true; } },
  };
  vm.runInNewContext('this.api=({' + balanced(rhiSource, 'invalidatePlanetMeshScene() {') + '});', context);
  assert.equal(context.api.invalidatePlanetMeshScene(), true);
  context.encoder = {};
  assert.throws(() => context.api.invalidatePlanetMeshScene(), /idle renderer/);
  assert.equal(invalidations, 1);
  context.disposed = true;
  assert.equal(context.api.invalidatePlanetMeshScene(), false);
  assert.equal(invalidations, 1);
});
