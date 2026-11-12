import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
function fixture(allPasses = false) {
  const passes = ['trace', 'direct', 'resolve', 'output',
    ...(allPasses ? ['glass', 'specular', 'glossy', 'indirect', 'atmosphere'] : [])];
  const stages = [{ id: 'directLeaf', file: 'direct.wgsl' }];
  const glass = [{ id: 'glassWrite', file: 'glassWrite.wgsl' }, { id: 'glassRead', file: 'glassRead.wgsl', readonly: true }];
  const specular = [{ id: 'specularRead', file: 'specularRead.wgsl', readonly: true }];
  const glossy = [{ id: 'glossyRead', file: 'glossyRead.wgsl', readonly: true }];
  const graph = stages => (_, options) => ({ files: Object.fromEntries(stages.map(s => [s.file, s.id + JSON.stringify(options)])), manifest: { bytesPerPixel: 16 } });
  const window = { EngineShaderChunks: { webgpuRay: {} }, EngineRayPassManifest: {
    createRuntimeRaySourceProvider: ray => ray,
    buildRayPassWGSL: (_, id, options) => id + JSON.stringify(options),
    buildDirectTransportWGSL: (_, options) => ({ files: { 'direct.wgsl': JSON.stringify(options) }, manifest: { bytesPerPixel: 16 } }),
    buildGlassTransportWGSL: graph(glass), buildSpecularTransportWGSL: graph(specular), buildGlossyTransportWGSL: graph(glossy),
    getGlassTransportStages: () => glass, getSpecularTransportStages: () => specular, SPECULAR_TRANSPORT_STAGES: specular,
    DIRECT_TRANSPORT_STAGES: stages, GLOSSY_TRANSPORT_STAGES: glossy,
    PRO_RENDER_CORE_ORDER: passes, PRO_RENDER_REFLECTION_ORDER: [], PRO_RENDER_OPTIONAL_ORDER: [],
    PASSES: Object.fromEntries(passes.map(id => [id, { entryPoints: { compute: 'main' } }])) } };
  const context = { window, GPUShaderStage: { COMPUTE: 4 }, console: { info() {} }, performance: { now: () => 0 } };
  vm.runInNewContext(read('../rhi/webgpu-pipeline-cache.js'), context);
  vm.runInNewContext(read('../rhi/webgpu-pro-pipelines.js'), context);
  const calls = [];
  let modules = 0;
  const device = { lost: new Promise(() => {}), limits: { maxBindGroups: 4 },
    createBindGroupLayout: descriptor => ({ descriptor }), createPipelineLayout: descriptor => descriptor,
    createShaderModule() { modules++; return { getCompilationInfo: async () => ({ messages: [] }) }; },
    async createComputePipelineAsync(descriptor) { calls.push(descriptor); return { descriptor }; } };
  const cache = window.EngineWebGPUPipelineCache.create();
  const create = (pipelineCache,extra={}) => window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,
    { maxSpheres: 32, sceneBuffers: {}, sceneTextures: {}, primaryTransmission: allPasses,
      primaryWater: false, worldGeometry: false, pipelineCache,...extra });
  return { cache, create, device, calls, get modules() { return modules; } };
}

test('actual Pro graph reuses immutable pipelines without repeating module validation', async () => {
  const f = fixture();
  const first = await f.create(f.cache);
  const count = f.modules;
  assert.equal(count, 4);
  await first.stopCompilation();
  const second = await f.create(f.cache);
  assert.equal(f.modules, count);
  assert.equal(f.calls.length, count);
  for (const id of ['trace', 'direct', 'resolve', 'output']) assert.equal(first.pipelines[id], second.pipelines[id]);
  assert.equal(f.cache.snapshot(f.device).hits, 4);
  await second.stopCompilation();
});

test('cached explicit layouts equal actual uncached Pro layouts including dynamic transport offsets', async () => {
  const f = fixture(true);
  await f.create(null);
  const uncached = f.calls.map(p => p.layout.bindGroupLayouts.map(g => g.descriptor));
  const start = f.calls.length;
  await f.create(f.cache);
  const cached = f.calls.slice(start).map(p => p.layout.bindGroupLayouts.map(g => g.descriptor));
  assert.deepEqual(JSON.parse(JSON.stringify(cached)), JSON.parse(JSON.stringify(uncached)));
  const transport = cached.find(groups => groups.length === 3)[2];
  assert.equal(transport.entries[1].buffer.hasDynamicOffset, true);
  assert.equal(transport.entries[1].buffer.minBindingSize, 16);
  assert.ok(cached.some(groups => groups[2]?.entries[0].buffer.type === 'read-only-storage'));
  assert.equal(cached.length, 10, 'all core, reflection, atmosphere and transport leaf layouts execute');
});

test('new Pro scene can retain pending pipeline while aborted scene cannot publish it',async()=>{
  const f=fixture(),controller=new AbortController();let release,entered;
  const enteredPromise=new Promise(resolve=>{entered=resolve;});
  const gate=new Promise(resolve=>{release=resolve;});
  f.device.createShaderModule=()=>({getCompilationInfo:()=>{entered();return gate;}});
  const old=f.create(f.cache,{signal:controller.signal});
  const rejected=assert.rejects(old,/old scene closed/);
  await enteredPromise;
  const next=f.create(f.cache);
  while(f.cache.snapshot(f.device).pendingHits<1)await new Promise(resolve=>setImmediate(resolve));
  controller.abort(Error('old scene closed'));release({messages:[]});
  const current=await next;await rejected;
  assert.equal(f.calls.length,4,'shared first pipeline plus three remaining passes, no duplicate build');
  assert.equal(f.cache.snapshot(f.device).rejectedBuilds,0);
  assert.equal(current.pipelines.trace.descriptor.compute.entryPoint,'main');
  await current.stopCompilation();
});
