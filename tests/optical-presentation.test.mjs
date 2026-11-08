import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createOpticalPresentationWGSL } from '../shaders/webgpu/optical-presentation.mjs';
import { createWebGPUOpticalPresentation } from '../rhi/webgpu-optical-presentation.mjs';

globalThis.GPUShaderStage = { COMPUTE: 4 };
globalThis.GPUTextureUsage = { STORAGE_BINDING: 1, TEXTURE_BINDING: 2 };
const h = await loadRayTransport('glass');
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false,
  cloudTransport: false, primarySkyDeferred: false, lineLighting: true };
function fake() {
  const calls = [], passes = [], device = {
    createShaderModule(d) { calls.push('module'); return { ...d, getCompilationInfo: async () => ({ messages: [] }) }; },
    createComputePipelineAsync: async d => (calls.push('pipeline'), d),
    createBindGroupLayout: d => d, createPipelineLayout: d => d,
    createBindGroup: d => (calls.push('group'), d),
  };
  const encoder = { beginComputePass() {
    const pass = { setPipeline(p) { this.pipeline = p; }, setBindGroup() {},
      dispatchWorkgroups(...size) { this.size = size; }, end() { this.ended = true; } };
    passes.push(pass); return pass;
  } };
  const texture = (format = 'rgba16float') => ({ width: 17, height: 9, format, usage: 3,
    createView() { return { texture: this }; }, destroy() { throw Error('Borrowed texture destroyed'); } });
  const input = () => ({ encoder, sceneGroup: {}, primary: [texture('rgba32float'), texture(), texture(), texture()],
    radiance: texture(), motion: texture(), scene: texture(), focus: texture(),
    primaryOwner: 'ray-aperture', lateRaster: false, eyeOffsetX: 0, postDof: false, postTemporal: false });
  return { device, calls, passes, input };
}
const make = (f, options = {}) => createWebGPUOpticalPresentation({ device: f.device, h, params, sceneLayout: {}, ...options });

test('presentation preserves canonical resolved optics but has no repeated DOF/history or raster-material velocity', () => {
  const source = createOpticalPresentationWGSL({ h, params });
  assert.match(source, /fn finishOptics/);
  assert.match(source, /opticalPresentMotion/);
  assert.match(h.builder.functionRange(source, 'loadPrimaryHit').text, /select\(h2.g, 0.0, rigid\)/);
  assert.doesNotMatch(source, /proGatherSample|proScreenDofColor|let characterMotion =/);
  assert.match(h.builder.functionRange(source, 'proStoreFocus').text, /vec4f\(0\.0, log2/);
  assert.match(h.builder.functionRange(source, 'proHistoryEligibility').text, /return 0\.0;/);
  for (const key of ['worldGeometry', 'primaryWater', 'cloudTransport', 'primarySkyDeferred'])
    assert.throws(() => createOpticalPresentationWGSL({ h, params: { ...params, [key]: true } }), /dry/);
});

test('Off compiles nothing; borrowed mono targets receive one output dispatch and are never destroyed', async () => {
  const f = fake(), owner = make(f);
  assert.equal(await owner.prepare(), false); assert.deepEqual(f.calls, []);
  assert.equal(await owner.prepare({ enabled: true }), true);
  owner.encode(f.input()); assert.equal(f.passes.length, 1);
  assert.deepEqual(f.passes[0].size, [3, 2]); assert.equal(f.passes[0].ended, true);
  assert.equal(owner.getStatus().ownedBytes, 0);
  assert.equal(await owner.prepare({ enabled: false }), false);
  assert.throws(() => owner.encode(f.input()), /not ready/);
  owner.dispose(); assert.throws(() => owner.encode(f.input()), /unavailable/);
});

test('unsupported ownership, alias, texture or extent rejects before any bind/dispatch', async () => {
  const f = fake(), owner = make(f); await owner.prepare({ enabled: true });
  for (const mutate of [o => { o.scene = o.radiance; }, o => { o.focus = o.primary[1]; },
    o => { o.postDof = true; }, o => { o.postTemporal = true; }, o => { o.lateRaster = true; },
    o => { o.eyeOffsetX = 17; }, o => { o.primaryOwner = 'raster'; },
    o => { o.motion.usage = 1; }, o => { o.scene.width--; }, o => { o.radiance.format = 'rgba32float'; },
    o => { o.primary[0].sampleCount = 4; }]) {
    const input = f.input(); mutate(input); const count = f.calls.length;
    assert.throws(() => owner.encode(input)); assert.equal(f.calls.length, count); assert.equal(f.passes.length, 0);
  }
  owner.dispose();
});

test('compiler failure latches, and dispose while compilation waits prevents late publication', async () => {
  const f = fake(), bad = make(f, { admitCompile() { throw Error('compiler stopped'); } });
  await assert.rejects(bad.prepare({ enabled: true }), /compiler stopped/);
  assert.throws(() => bad.prepare({ enabled: true }), /unavailable/); bad.dispose();
  let resume; const gate = new Promise(resolve => { resume = resolve; });
  const owner = make(f, { admitCompile: async work => { await gate; return work(); } });
  const pending = owner.prepare({ enabled: true }); owner.dispose(); resume();
  assert.equal(await pending, false); assert.equal(owner.getStatus().ready, false);
  assert.deepEqual(f.calls, []);
});
