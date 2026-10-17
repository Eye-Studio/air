import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

function harness() {
  const calls = [], allocations = [];
  const stages = kind => [{id: kind + 'Prepare', file: kind + '-prepare.wgsl'}];
  const build = kind => (_ray, params) => {
    calls.push({kind, params: {...params}});
    return {files: {[kind + '-prepare.wgsl']: 'fn entry() {}'}};
  };
  const window = {
    EngineShaderChunks: {webgpuRay: {}},
    EngineRayPassManifest: {
      buildRayPassWGSL(_ray, kind, params) { calls.push({kind, params: {...params}}); return 'fn entry() {}'; },
      buildDirectTransportWGSL: build('direct'), buildGlassTransportWGSL: build('glass'),
      buildSpecularTransportWGSL: build('specular'), buildGlossyTransportWGSL: build('glossy'),
      DIRECT_TRANSPORT_STAGES: stages('direct'), GLASS_TRANSPORT_STAGES: stages('glass'),
      SPECULAR_TRANSPORT_STAGES: stages('specular'), GLOSSY_TRANSPORT_STAGES: stages('glossy'),
      PASSES: Object.fromEntries(['trace', 'output'].map(id => [id, {entryPoints: {compute: 'entry'}}])),
      PRO_RENDER_CORE_ORDER: ['trace', 'direct', 'output'],
      PRO_RENDER_REFLECTION_ORDER: ['glass', 'specular', 'glossy'], PRO_RENDER_OPTIONAL_ORDER: [],
    },
  };
  vm.runInNewContext(read('rhi/webgpu-pro-pipelines.js'), {
    window, GPUShaderStage: {COMPUTE: 4}, performance, console: {info() {}},
  });
  const device = {
    createBindGroupLayout(d) { allocations.push(d); return d; },
    createPipelineLayout: d => d,
    createShaderModule: d => ({...d, getCompilationInfo: async () => ({messages: []})}),
    createComputePipelineAsync: async d => d,
  };
  return {calls, allocations, create: options => window.EngineWebGPUProPipelines
    .createWebGPUProRenderPipelines(device, {maxSpheres: 32, sceneBuffers: {}, sceneTextures: {}, ...options})};
}

test('scene flags reach ordinary and every staged builder without bypassing compilation lifecycle', async () => {
  for (const options of [{}, {surfaceWater: false}, {surfaceWater: false, worldGeometry: false},
    {surfaceWater: true, verifiedWaterLaunch: true}]) {
    const h = harness();
    const api = await h.create(options);
    for (const kind of ['glass', 'specular', 'glossy']) await api.compilePass(kind);
    assert.deepEqual(h.calls.map(x => x.kind).sort(), ['direct', 'glass', 'glossy', 'output', 'specular', 'trace']);
    for (const {params} of h.calls) assert.deepEqual(params, {
      maxSpheres: 32, worldGeometry: true, surfaceWater: true, verifiedWaterLaunch: false, ...options,
    });
    await api.stopCompilation();
    await assert.rejects(api.compilePass('trace'), /disposed/);
  }
});

test('malformed capability flags fail before GPU resource creation', async () => {
  for (const key of ['surfaceWater', 'verifiedWaterLaunch']) for (const value of [null, 0, 1, 'false', []]) {
    const h = harness();
    await assert.rejects(h.create({[key]: value}), new RegExp(key + ' must be boolean'));
    assert.equal(h.allocations.length, 0);
  }
});

test('game-to-RHI admission rejects added water before any frame mutation', () => {
  assert.match(read('env/browser/app.js'), /surfaceWater: waterBodies\.length > 0/);
  const source = read('rhi/webgpu.js');
  assert.match(source, /worldGeometry,\s+surfaceWater,/);
  const start = source.indexOf('        if (!surfaceWater && nextFrame.waterBodies?.length)');
  const end = source.indexOf('        if (!worldGeometry', start);
  assert.ok(start > source.indexOf('beginFrame(nextFrame)') && end > start);
  assert.ok(end < source.indexOf('        frame = nextFrame;', end));
  const guard = new vm.Script(source.slice(start, end));
  for (const surfaceWater of [true, false]) for (const waterBodies of [undefined, [], [{}]]) {
    const run = () => guard.runInNewContext({surfaceWater, nextFrame: {waterBodies}});
    if (!surfaceWater && waterBodies?.length) assert.throws(run, /recreate RHI/);
    else run();
  }
});
