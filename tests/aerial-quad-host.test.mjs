import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function fixture({ worldGeometry = true, cloudTransport = false } = {}) {
  const events = [], stages = [{ id: 'directLeaf', file: 'direct.wgsl' }];
  const passes = ['trace', 'resolve', 'output', 'atmosphere'];
  const window = { EngineShaderChunks: { webgpuRay: {} }, EngineRayPassManifest: {
    buildRayPassWGSL: (_, id, params) => { events.push(['source', id, params]); return JSON.stringify({ id, ...params }); },
    buildDirectTransportWGSL: () => ({ files: { 'direct.wgsl': 'direct' }, manifest: { bytesPerPixel: 16 } }),
    getGlassTransportStages: () => [], getDirectTransportStages: () => stages,
    DIRECT_TRANSPORT_STAGES: stages, SPECULAR_TRANSPORT_STAGES: [], GLOSSY_TRANSPORT_STAGES: [],
    PASSES: Object.fromEntries(passes.map(id => [id, { entryPoints: { compute: 'main' } }])),
    PRO_RENDER_CORE_ORDER: ['trace', 'direct', 'resolve', 'output'],
    PRO_RENDER_REFLECTION_ORDER: [], PRO_RENDER_OPTIONAL_ORDER: [],
  } };
  const context = { window, GPUShaderStage: { COMPUTE: 4 }, console: { info() {} }, performance: { now: () => 0 } };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8'), context);
  const device = {
    createBindGroupLayout: descriptor => ({ descriptor }), createPipelineLayout: descriptor => ({ descriptor }),
    createShaderModule: descriptor => ({ descriptor, getCompilationInfo: async () => ({ messages: [] }) }),
    createComputePipelineAsync: async descriptor => ({ descriptor }),
  };
  const ready = window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres: 1, worldGeometry, primaryWater: false, primaryTransmission: false,
    sceneBuffers: {}, sceneTextures: {}, cloudTransport,
  });
  return { ready, events };
}

test('candidate compilation is explicit, reuses queue/layout, and does not replace baseline until enabled', async () => {
  const f = fixture(), pro = await f.ready;
  assert.ok(f.events.every(event => !event[2].aerialQuad));
  const baseline = pro.pipelines.atmosphere;
  assert.equal(pro.getAtmospherePipeline('atmosphere'), baseline);
  assert.throws(() => pro.setAerialQuadEnabled(true), /not ready/);
  assert.throws(() => pro.setAerialQuadEnabled(1), /boolean/);
  await pro.prepareAerialQuad();
  assert.equal(f.events.filter(event => event[2].aerialQuad).length, 1);
  assert.equal(pro.getAtmospherePipeline('atmosphere'), baseline);
  pro.setAerialQuadEnabled(true);
  const candidate = pro.getAtmospherePipeline('atmosphere');
  assert.notEqual(candidate, baseline);
  assert.equal(candidate.descriptor.compute.entryPoint, baseline.descriptor.compute.entryPoint);
  assert.equal(candidate.descriptor.layout.descriptor.bindGroupLayouts[1], baseline.descriptor.layout.descriptor.bindGroupLayouts[1]);
  assert.equal(pro.getAtmospherePipeline('trace'), pro.pipelines.trace);
  await pro.prepareAerialQuad();
  assert.equal(f.events.filter(event => event[2].aerialQuad).length, 1);
  pro.setAerialQuadEnabled(false);
  assert.equal(pro.getAtmospherePipeline('atmosphere'), baseline);
  await pro.stopCompilation();
  await assert.rejects(pro.prepareAerialQuad(), /disposed/);
});

test('unsupported world or cloudy graph never compiles this approximation', async () => {
  for (const options of [{ worldGeometry: false }, { cloudTransport: true }]) {
    const f = fixture(options), pro = await f.ready;
    await assert.rejects(pro.prepareAerialQuad(), /ordinary clear dry-world/);
    assert.ok(f.events.every(event => !event[2].aerialQuad));
    await pro.stopCompilation();
  }
});

test('QA admission stays loopback precision-only and scene-owned', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('    if (precisionQA) {', app.indexOf('async function boot()'));
  const end = app.indexOf('    if(rocketMission)', start);
  assert.match(app.slice(start, end), /framePerfEnabled[^\n]+get\('aerialQuad'\) === '1'/);
  assert.match(app.slice(start, end), /EngineAerialQuadQA.create\(\{ rhi, signal: sceneLifetime.signal \}\)/);
  const controller = readFileSync(new URL('../env/browser/aerial-quad-qa.js', import.meta.url), 'utf8');
  assert.match(controller, /signal.addEventListener\('abort', dispose/);
  assert.match(controller, /if \(closed\) return;/);
  assert.match(controller, /panel.remove\(\)/);
});
