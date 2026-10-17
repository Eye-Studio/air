import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
async function fixture({worldGeometry = false, primaryTransmission = true, available = true, pauseGlass = false} = {}) {
  const compiled = [], generated = [];
  let resolveGlass, allocations = 0;
  const pending = new Promise(resolve => {resolveGlass = resolve;});
  const stages = kind => (kind === 'glass' ? ['Prepare','Expand','Lighting','Compose'] : ['Prepare'])
    .map(name => ({id: kind + name, file: kind + '-' + name + '.wgsl'}));
  const build = kind => () => {
    generated.push(kind);
    return {files: Object.fromEntries(stages(kind).map(stage => [stage.file, 'fn entry() {}'])), manifest: {bytesPerPixel: 64}};
  };
  const window = {EngineShaderChunks: {webgpuRay: {}},
    EngineGlassTransportBuilder: available ? {generateGlassBypass(source, options) {
      assert.equal(options.worldGeometry, false); generated.push('bypass'); return '// bypass\nfn glassMain() {}';
    }} : {},
    EngineWebGPUGlassTransport: {createWebGPUGlassTransport() {allocations++; return {}; }},
    EngineRayPassManifest: {
      buildRayPassWGSL: () => 'fn entry() {}',
      buildDirectTransportWGSL: build('direct'), buildGlassTransportWGSL: build('glass'),
      buildSpecularTransportWGSL: build('specular'), buildGlossyTransportWGSL: build('glossy'),
      DIRECT_TRANSPORT_STAGES: stages('direct'), GLASS_TRANSPORT_STAGES: stages('glass'),
      SPECULAR_TRANSPORT_STAGES: stages('specular'), GLOSSY_TRANSPORT_STAGES: stages('glossy'),
      PASSES: Object.fromEntries(['trace','output','glass'].map(id => [id, {entryPoints: {compute: id + 'Main'}}])),
      PRO_RENDER_CORE_ORDER: ['trace','direct','output'], PRO_RENDER_REFLECTION_ORDER: ['glass'], PRO_RENDER_OPTIONAL_ORDER: [],
    },
  };
  vm.runInNewContext(read('rhi/webgpu-pro-pipelines.js'), {window, GPUShaderStage: {COMPUTE: 4}, performance, console: {info() {}}});
  const device = {createBindGroupLayout: d => d, createPipelineLayout: d => d,
    createShaderModule: d => ({...d, getCompilationInfo: () => pauseGlass && d.label === 'pro-glass'
      ? pending : Promise.resolve({messages: []})}),
    createComputePipelineAsync: async d => {compiled.push(d); return d;}};
  const api = await window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,
    {maxSpheres: 32, worldGeometry, primaryTransmission});
  return {api, compiled, generated, allocations: () => allocations, resolveGlass};
}

test('available local bypass is one two-group pipeline with no continuation allocation', async () => {
  const f = await fixture();
  await Promise.all([f.api.compilePass('glass'), f.api.compilePass('glass')]);
  const glass = f.compiled.filter(p => p.label.startsWith('pro-glass'));
  assert.equal(glass.length, 1);
  assert.equal(glass[0].layout.bindGroupLayouts.length, 2);
  assert.equal(glass[0].compute.entryPoint, 'glassMain');
  assert.deepEqual(f.generated.filter(x => x === 'bypass' || x === 'glass'), ['bypass']);
  assert.equal(f.api.glassTransportRequired, false);
  assert.throws(() => {f.api.glassTransportRequired = true;}, TypeError);
  await assert.rejects(f.api.compilePass('glassPrepare'), /no continuation stages/);
  assert.throws(() => f.api.createGlassTransportResources(64,64), /must not allocate/);
  assert.equal(f.allocations(), 0);
});

test('world scenes and older builders retain the four-stage path', async () => {
  for (const options of [{worldGeometry: true}, {available: false}]) {
    const f = await fixture(options);
    await f.api.compilePass('glass');
    const glass = f.compiled.filter(p => p.label.startsWith('pro-glass'));
    assert.equal(glass.length, 4);
    assert.ok(glass.every(p => p.layout.bindGroupLayouts.length === 3));
    assert.equal(f.api.glassTransportRequired, true);
    f.api.createGlassTransportResources(64,64);
    assert.equal(f.allocations(), 1);
  }
});

test('ordinary opaque Lab still has ZERO glass work, never a newly added bypass', async () => {
  for (const available of [true, false]) {
    const f = await fixture({primaryTransmission: false, available});
    await f.api.compileReflectionPasses();
    await assert.rejects(f.api.compilePass('glass'), /absent/);
    await assert.rejects(f.api.compilePass('glassPrepare'), /absent/);
    assert.equal(f.compiled.filter(p => p.label.startsWith('pro-glass')).length, 0);
    assert.equal(f.generated.includes('bypass'), false);
    assert.equal(f.allocations(), 0);
    assert.equal(f.api.glassTransportRequired, false);
  }
});

test('local bypass obeys disposal during asynchronous shader validation', async () => {
  const f = await fixture({pauseGlass: true});
  const pending = f.api.compilePass('glass');
  const stopped = f.api.stopCompilation();
  f.resolveGlass({messages: []});
  await assert.rejects(pending, /disposed/);
  await stopped;
  assert.equal(f.compiled.filter(p => p.label.startsWith('pro-glass')).length, 0);
});

test('frame targets execute bypass once over an odd-size view without scratch', () => {
  const window = {};
  vm.runInNewContext(read('rhi/webgpu-frame-targets.js'), {window});
  const target = window.EngineWebGPUFrameTargets.createWebGPUFrameTargets({device: {}});
  const calls = [];
  const encoder = {beginComputePass() {return {setPipeline() {}, setBindGroup() {},
    dispatchWorkgroups(...n) {calls.push(n);}, end() {}};}};
  target.dispatchProRender(encoder, {glassTransportRequired: false, pipelines: {glass: {}},
    getDispatchOrder: () => ['glass'], createGlassTransportResources() {assert.fail('scratch allocation');}},
  {}, {glass: {}}, {viewWidth: 257, viewHeight: 129});
  assert.deepEqual(calls, [[33,17]]);
  target.dispose();
});
