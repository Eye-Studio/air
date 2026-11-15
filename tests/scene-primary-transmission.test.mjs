import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
function host({ failPipelineOnce = null, shaderWork, pipelineWork, deferredSky = false, cloudStrideMismatch = false } = {}) {
  const built = [], modules = [], groups = [];
  const pipelineAttempts = [];
  const stages = name => (name === 'direct' ? ['Prepare', 'Lighting', 'Compose']
    : ['Prepare', 'Expand', 'Lighting', 'Compose']).map(suffix => ({
    id: name + suffix, file: name + suffix + '.wgsl', readonly: suffix === 'Compose',
  }));
  const manifest = {
    PRO_RENDER_CORE_ORDER: ['trace', 'direct', 'resolve', 'output'],
    PRO_RENDER_REFLECTION_ORDER: ['glass', 'specular', 'glossy', 'indirect', 'atmosphere'],
    PRO_RENDER_OPTIONAL_ORDER: ['outputDof'],
    PASSES: Object.fromEntries(['trace', 'resolve', 'output', 'indirect', 'atmosphere', 'outputDof']
      .map(id => [id, { entryPoints: { compute: id + 'Main' } }])),
    buildRayPassWGSL: (_, id, options) => 'fixture:' + id + ':clouds=' + options.cloudTransport,
  };
  for (const name of ['Glass', 'Specular', 'Direct', 'Glossy']) {
    const id = name.toLowerCase();
    const list = stages(id);
    manifest[id.toUpperCase() + '_TRANSPORT_STAGES'] = list;
    manifest['build' + name + 'TransportWGSL'] = (_, options) => {
      built.push(id);
      return { files: Object.fromEntries(list.map(stage => [stage.file, 'fixture:' + stage.id + ':clouds=' + options.cloudTransport])),
        manifest: { bytesPerPixel: cloudStrideMismatch && options.cloudTransport ? 32 : 16,
          primarySkyDeferred: id === 'direct' && deferredSky } };
    };
  }
  manifest.createRuntimeRaySourceProvider = ray => ray;
  manifest.getGlassTransportStages = () => manifest.GLASS_TRANSPORT_STAGES;
  manifest.getSpecularTransportStages = () => manifest.SPECULAR_TRANSPORT_STAGES;
  const device = {
    createBindGroupLayout: descriptor => descriptor,
    createPipelineLayout: descriptor => descriptor,
    createBindGroup: descriptor => { groups.push(descriptor); return descriptor; },
    createShaderModule: descriptor => {
      modules.push(descriptor.label);
      return { code: descriptor.code, getCompilationInfo: async () => {
        await shaderWork?.(descriptor);
        return { messages: [] };
      } };
    },
    createComputePipelineAsync: async descriptor => {
      pipelineAttempts.push(descriptor.label);
      await pipelineWork?.(descriptor);
      if (descriptor.label === failPipelineOnce) {
        failPipelineOnce = null;
        throw new Error('transient pipeline failure');
      }
      return descriptor;
    },
  };
  const context = { performance, console: { info() {} }, GPUShaderStage: { COMPUTE: 4 },
    window: { EngineRayPassManifest: manifest, EngineShaderChunks: { webgpuRay: {} } } };
  vm.runInNewContext(readFileSync(new URL('../engine/render/reflection-demand.js', import.meta.url), 'utf8'), context);
  vm.runInNewContext(source, context);
  return { built, modules, groups, pipelineAttempts, create: options => context.window.EngineWebGPUProPipelines
    .createWebGPUProRenderPipelines(device, { maxSpheres: 1, ...options }) };
}

function gate() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('disabled dry specular compiles only required Glass and atmosphere and reads their real color owner', async () => {
  for (const primaryTransmission of [false,true]) {
    const state=host(),owner=await state.create({primaryTransmission,primaryWater:false,worldGeometry:true});
    const options={skipSpecular:true,skipGlossy:true,skipIndirect:true};
    await owner.compileReflectionPasses(options);
    assert.ok(!state.built.includes('specular'));assert.ok(!state.built.includes('glossy'));
    assert.equal(state.built.includes('glass'),primaryTransmission);
    assert.equal(owner.hasReflectionPasses(options),true);
    assert.equal(owner.hasReflectionPasses({skipGlossy:true,skipIndirect:true}),false);
    const plan=owner.getDispatchPlan(options);
    assert.deepEqual(Array.from(plan.passes),['trace','direct',...(primaryTransmission?['glass']:[]),'atmosphere','output']);
    assert.equal(plan.atmosphereInput,primaryTransmission?'fxScratch':'litColor');
    await owner.compileReflectionPasses({skipGlossy:true,skipIndirect:true});
    assert.equal(state.built.filter(id=>id==='specular').length,1);
    assert.equal(owner.hasReflectionPasses({skipGlossy:true,skipIndirect:true}),true);
    assert.equal(owner.getDispatchPlan(options).passes.includes('specular'),false,'OFF still bypasses an already compiled family');
    assert.equal(owner.getDispatchPlan({skipGlossy:true,skipIndirect:true}).passes.includes('specular'),true);
  }
});

test('specular bypass fails closed for water, consumers, malformed demand and explicit custom graphs',async()=>{
  const state=host(),wet=await state.create({primaryWater:true});
  await assert.rejects(wet.compileReflectionPasses({skipSpecular:true,skipGlossy:true,skipIndirect:true}),/dry topology/);
  const dry=await host().create({primaryWater:false});
  for(const options of [{skipSpecular:true},{skipSpecular:null},{skipSpecular:true,skipGlossy:true}]) {
    assert.throws(()=>dry.getDispatchPlan(options),/Specular|specular/);
    await assert.rejects(dry.compileReflectionPasses(options),/Specular|specular/);
  }
  assert.throws(()=>dry.getDispatchPlan({skipSpecular:true,skipGlossy:true,skipIndirect:true,midPassIds:['atmosphere']}),/Explicit mid-pass/);
});
const tick = () => new Promise(resolve => setImmediate(resolve));

async function cloudState(owner, expected) {
  for (let i = 0; i < 100; i++) {
    if (owner.getCloudTransportStatus().state === expected) return;
    await tick();
  }
  assert.equal(owner.getCloudTransportStatus().state, expected, JSON.stringify(owner.getCloudTransportStatus()));
}

test('cloud variant stays private, serializes with clear optional jobs and preserves layout identity', async () => {
  const blocked = gate(); let active = 0, maximum = 0;
  const state = host({ pipelineWork: async descriptor => {
    active++; maximum = Math.max(active, maximum);
    try {
      if (descriptor.label === 'pro-trace-pipeline' && descriptor.compute.module.code.endsWith('clouds=true')) await blocked.promise;
    } finally { active--; }
  } });
  const owner = await state.create({ cloudTransport: false });
  const clear = owner.pipelines, layout = clear.trace.layout;
  assert.ok(clear.trace.compute.module.code.endsWith('clouds=false'));
  owner.setCloudTransportDemand(true); await tick();
  assert.equal(owner.cloudTransport, false); assert.equal(owner.pipelines, clear);
  assert.equal(owner.publishCloudTransport(), false);
  const dof = owner.ensureOutputDof();
  blocked.resolve(); await dof; await cloudState(owner, 'prepared');
  assert.equal(owner.pipelines, clear, 'ready bank is not visible before a frame boundary');
  assert.equal(owner.publishCloudTransport(), true);
  assert.equal(owner.cloudTransport, true); assert.notEqual(owner.pipelines, clear);
  assert.equal(owner.pipelines.trace.layout, layout);
  assert.equal(owner.hasOutputDof(), true);
  assert.equal(owner.pipelines.outputDof.compute.module.code.endsWith('clouds=true'), true);
  assert.equal(maximum, 1, 'one device compiler queue across both variants');
  owner.setCloudTransportDemand(false);
  assert.equal(owner.cloudTransport, true, 'OFF uses uniforms without recompiling a prepared capability');
  await owner.stopCompilation();
});

test('cloud OFF pauses queued work, drains active work and reuses it on explicit ON', async () => {
  const blocked = gate(), full = [];
  const state = host({ pipelineWork: async descriptor => {
    if (!descriptor.compute.module.code.endsWith('clouds=true')) return;
    full.push(descriptor.label);
    if (descriptor.label === 'pro-trace-pipeline') await blocked.promise;
  } });
  const owner = await state.create({ cloudTransport: false });
  owner.setCloudTransportDemand(true); await tick();
  owner.setCloudTransportDemand(false); blocked.resolve();
  await cloudState(owner, 'idle');
  assert.deepEqual(full, ['pro-trace-pipeline']);
  assert.equal(owner.publishCloudTransport(), false); assert.equal(owner.cloudTransport, false);
  for (let i = 0; i < 20; i++) owner.setCloudTransportDemand(false);
  assert.deepEqual(full, ['pro-trace-pipeline']);
  owner.setCloudTransportDemand(true); await cloudState(owner, 'prepared');
  assert.equal(full.filter(id => id === 'pro-trace-pipeline').length, 1);
  assert.equal(owner.publishCloudTransport(), true);
  await owner.stopCompilation();
});

test('falsey cloud compiler failures latch until an explicit OFF/ON instead of retrying every frame', async () => {
  let fail = true, attempts = 0;
  const state = host({ pipelineWork: descriptor => {
    if (descriptor.label === 'pro-trace-pipeline' && descriptor.compute.module.code.endsWith('clouds=true')) {
      attempts++; if (fail) { fail = false; throw false; }
    }
  } });
  const owner = await state.create({ cloudTransport: false });
  owner.setCloudTransportDemand(true); await cloudState(owner, 'error');
  assert.equal(owner.getCloudTransportStatus().error, 'false');
  for (let i = 0; i < 100; i++) owner.setCloudTransportDemand(true);
  await tick(); assert.equal(attempts, 1); assert.equal(owner.publishCloudTransport(), false);
  owner.setCloudTransportDemand(false); owner.setCloudTransportDemand(true);
  await cloudState(owner, 'prepared'); assert.equal(attempts, 2);
  assert.equal(owner.publishCloudTransport(), true); await owner.stopCompilation();
});

test('cloud publication rechecks late optional demand even after preparation completed', async () => {
  const state = host(), owner = await state.create({ cloudTransport: false });
  owner.setCloudTransportDemand(true); await cloudState(owner, 'prepared');
  const dof = owner.ensureOutputDof();
  assert.equal(owner.publishCloudTransport(), false, 'missing new optional pipeline must postpone the swap');
  await dof; await cloudState(owner, 'prepared');
  assert.equal(owner.publishCloudTransport(), true); assert.equal(owner.hasOutputDof(), true);
  await owner.stopCompilation();
});

test('disposal drains both banks and never admits queued variant work or a late publication', async () => {
  const blocked = gate(), full = [];
  const state = host({ pipelineWork: async descriptor => {
    if (!descriptor.compute.module.code.endsWith('clouds=true')) return;
    full.push(descriptor.label); await blocked.promise;
  } });
  const owner = await state.create({ cloudTransport: false });
  owner.setCloudTransportDemand(true); await tick();
  const optional = assert.rejects(owner.compilePass('indirect'), /disposed/);
  let retired = false;
  const retirement = owner.stopCompilation().then(() => { retired = true; });
  await tick(); assert.equal(retired, false);
  blocked.resolve(); await Promise.all([retirement, optional]);
  assert.deepEqual(full, ['pro-trace-pipeline']);
  assert.equal(owner.cloudTransport, false); assert.equal(owner.publishCloudTransport(), false);
  assert.throws(() => owner.setCloudTransportDemand(true), /disposed/);
});

test('cloud variants reject transport stride drift and include cooperative cloud atmosphere before publication', async () => {
  const mismatch = host({ cloudStrideMismatch: true });
  const rejected = await mismatch.create({ cloudTransport: false });
  rejected.setCloudTransportDemand(true); await cloudState(rejected, 'error');
  assert.match(rejected.getCloudTransportStatus().error, /storage stride/);
  assert.equal(rejected.publishCloudTransport(), false); assert.equal(rejected.cloudTransport, false);
  await rejected.stopCompilation();
  const state = host(), owner = await state.create({ cloudTransport: false, cooperativeAtmosphere: true, primaryWater: false });
  owner.setCloudTransportDemand(true); await cloudState(owner, 'prepared');
  assert.equal(owner.publishCloudTransport(), true);
  assert.ok(owner.pipelines.atmosphereClouds);
  await owner.stopCompilation();
  const eager = host(), full = await eager.create({ cloudTransport: true, cooperativeAtmosphere: true, primaryWater: false });
  assert.ok(full.pipelines.atmosphereClouds, 'initial full cooperative capability must already own legacy cloud atmosphere');
  full.setCloudTransportDemand(true);
  assert.equal(full.getCloudTransportStatus().state, 'ready'); await full.stopCompilation();
  const failed = host({ failPipelineOnce: 'pro-atmosphereClouds-pipeline' });
  await assert.rejects(failed.create({ cloudTransport: true, cooperativeAtmosphere: true, primaryWater: false }), /transient pipeline failure/);
});

test('core leaf compilation is serial and abort drops queued modules before driver submission', async () => {
  const blocked = gate(), controller = new AbortController();
  const state = host({ shaderWork: () => blocked.promise });
  const creation = state.create({ signal: controller.signal });
  const rejected = assert.rejects(creation, { name: 'AbortError' });
  await tick();
  assert.deepEqual(state.modules, ['pro-trace']);
  assert.deepEqual(state.pipelineAttempts, []);
  controller.abort();
  blocked.resolve();
  await rejected;
  assert.deepEqual(state.modules, ['pro-trace'], 'queued core modules must not reach the driver');
  assert.deepEqual(state.pipelineAttempts, []);
});

test('stop drains an active optional compiler and drops queued work without publishing late pipelines', async () => {
  const blocked = gate();
  const state = host({ pipelineWork: descriptor => descriptor.label === 'pro-indirect-pipeline' ? blocked.promise : undefined });
  const owner = await state.create({});
  const indirect = owner.compilePass('indirect');
  const dof = owner.ensureOutputDof();
  const checks = [assert.rejects(indirect, /disposed/), assert.rejects(dof, /disposed/)];
  await tick();
  assert.equal(state.modules.at(-1), 'pro-indirect');
  assert.equal(state.modules.includes('pro-outputDof'), false);
  let retired = false;
  const retirement = owner.stopCompilation().then(() => { retired = true; });
  await tick();
  assert.equal(retired, false, 'active driver work still owns its device');
  blocked.resolve();
  await Promise.all([...checks, retirement]);
  assert.equal(owner.hasIndirectPass(), false);
  assert.equal(owner.hasOutputDof(), false);
  assert.equal(state.modules.includes('pro-outputDof'), false);
});

test('abort during a delayed stage reporter prevents shader submission', async () => {
  const controller = new AbortController(), blocked = gate();
  const state = host();
  const creation = state.create({ signal: controller.signal, onStage: async (label, work) => {
    if (label === 'Pro Render · core passes') await blocked.promise;
    return work();
  } });
  const rejected = assert.rejects(creation, { name: 'AbortError' });
  controller.abort();
  blocked.resolve();
  await rejected;
  assert.deepEqual(state.modules, []);
});

test('closing during a delayed pipeline reporter does not submit driver work', async () => {
  const blocked = gate();
  const state = host();
  const owner = await state.create({ onStage: async (label, work) => {
    if (label === 'outputDof · pipeline') await blocked.promise;
    return work();
  } });
  const compilation = owner.ensureOutputDof();
  const rejected = assert.rejects(compilation, /disposed/);
  await tick();
  assert.ok(state.modules.includes('pro-outputDof'));
  assert.equal(state.pipelineAttempts.includes('pro-outputDof-pipeline'), false);
  const retirement = owner.stopCompilation();
  blocked.resolve();
  await Promise.all([rejected, retirement]);
  assert.equal(state.pipelineAttempts.includes('pro-outputDof-pipeline'), false);
});

test('explicit retry evicts failed stage/family promises but keeps successful stage pipelines', async () => {
  const state = host({ failPipelineOnce: 'pro-glossyLighting-pipeline' });
  const owner = await state.create({});
  await owner.compileReflectionPasses({ skipGlossy: true });
  await assert.rejects(owner.compilePass('glossy'), /transient pipeline failure/);
  assert.equal(owner.hasGlossyPass(), false);
  await owner.compilePass('glossy');
  assert.equal(owner.hasGlossyPass(), true);
  const count = name => state.pipelineAttempts.filter(label => label === `pro-${name}-pipeline`).length;
  assert.equal(count('glossyPrepare'), 1);
  assert.equal(count('glossyExpand'), 1);
  assert.equal(count('glossyLighting'), 2);
  assert.equal(count('glossyCompose'), 1);
  await owner.stopCompilation();
});

test('transport pipelines share lower layouts across write/read continuation transitions', async () => {
  const state = host();
  const owner = await state.create({ primaryTransmission: true });
  await owner.compileReflectionPasses();
  for (const family of ['direct', 'glass', 'specular', 'glossy']) {
    const stages = Object.entries(owner.pipelines)
      .filter(([name]) => name.startsWith(family) && name !== family)
      .map(([, pipeline]) => pipeline.layout.bindGroupLayouts);
    assert.ok(stages.length >= 3, family);
    assert.ok(stages[0][0] && stages[0][1]);
    for (const layouts of stages) {
      assert.equal(layouts[0], stages[0][0], `${family} scene layout identity`);
      assert.equal(layouts[1], stages[0][1], `${family} effects layout identity`);
    }
    assert.notEqual(stages[0][2], stages.at(-1)[2], `${family} read/write layout transition`);
  }
  await owner.stopCompilation();
});

test('base reflections can omit glossy compilation and preserve color flow through a copy node', async () => {
  const state = host();
  const owner = await state.create({ primaryTransmission: false });
  await owner.compileReflectionPasses({ skipGlossy: true });
  assert.equal(owner.hasReflectionPasses({ skipGlossy: true }), true);
  assert.equal(owner.hasReflectionPasses(), false);
  assert.equal(owner.hasGlossyPass(), false);
  assert.equal(state.built.includes('glossy'), false);
  assert.equal(state.modules.some(name => name.startsWith('pro-glossy')), false);
  assert.deepEqual(Array.from(owner.getDispatchOrder({ skipGlossy: true })),
    ['trace', 'direct', 'specular', 'glossyCopy', 'indirect', 'atmosphere', 'output']);
  await owner.compileReflectionPasses();
  assert.equal(owner.hasGlossyPass(), true);
  assert.equal(owner.hasReflectionPasses(), true);
  assert.deepEqual(Array.from(owner.getDispatchOrder()),
    ['trace', 'direct', 'specular', 'glossy', 'indirect', 'atmosphere', 'output']);
  assert.equal(state.built.filter(name => name === 'glossy').length, 1);
  await owner.compileReflectionPasses({ skipGlossy: true });
  assert.equal(state.built.filter(name => name === 'glossy').length, 1);
  await owner.stopCompilation();
});

test('indirect is demand-compiled and inactive inverse copies fold only when adjacent', async () => {
  const state = host();
  const owner = await state.create({ primaryTransmission: false });
  await owner.compileReflectionPasses({ skipGlossy: true, skipIndirect: true });
  assert.equal(owner.hasReflectionPasses({skipGlossy:true,skipIndirect:true}), true);
  assert.equal(owner.hasIndirectPass(), false);
  assert.equal(state.modules.includes('pro-indirect'), false);
  assert.deepEqual(Array.from(owner.getDispatchOrder({skipGlossy:true,skipIndirect:true})),
    ['trace','direct','specular','atmosphere','output']);
  await owner.compilePass('glossy');
  assert.deepEqual(Array.from(owner.getDispatchOrder({skipIndirect:true})),
    ['trace','direct','specular','glossy','indirectCopy','atmosphere','output']);
  await owner.compilePass('indirect');
  assert.equal(owner.hasIndirectPass(), true);
  assert.equal(owner.hasReflectionPasses(), true);
  assert.deepEqual(Array.from(owner.getDispatchOrder()),
    ['trace','direct','specular','glossy','indirect','atmosphere','output']);
  await owner.stopCompilation();
});

test('malformed optional reflection demand cannot silently disable glossy work', async () => {
  const state = host();
  const owner = await state.create({});
  for (const skipGlossy of [null, 0, 1, 'false', [], {}]) {
    await assert.rejects(owner.compileReflectionPasses({ skipGlossy }), /must be boolean/);
    assert.throws(() => owner.hasReflectionPasses({ skipGlossy }), /must be boolean/);
    assert.throws(() => owner.getDispatchOrder({ skipGlossy }), /must be boolean/);
  }
  assert.equal(state.built.includes('glossy'), false);
  for (const skipIndirect of [null, 0, 1, 'false', [], {}]) {
    await assert.rejects(owner.compileReflectionPasses({ skipIndirect }), /must be boolean/);
    assert.throws(() => owner.hasReflectionPasses({ skipIndirect }), /must be boolean/);
    assert.throws(() => owner.getDispatchOrder({ skipIndirect }), /must be boolean/);
  }
  await owner.stopCompilation();
});

test('opaque scene never generates/compiles glass, waits only for required reflections and rejects explicit admission', async () => {
  const state = host(), pipelines = await state.create({ primaryTransmission: false });
  assert.equal(pipelines.hasReflectionPasses(), false);
  assert.deepEqual(Array.from(pipelines.getDispatchOrder()), ['trace', 'direct', 'atmosphere', 'output']);
  await pipelines.compileReflectionPasses();
  assert.equal(pipelines.hasReflectionPasses(), true);
  assert.deepEqual(Array.from(pipelines.reflectionPassOrder), ['specular', 'glossy', 'indirect', 'atmosphere']);
  assert.deepEqual(Array.from(pipelines.getDispatchOrder()), ['trace', 'direct', 'specular', 'glossy', 'indirect', 'atmosphere', 'output']);
  assert.equal(state.built.includes('glass'), false);
  assert.equal(state.modules.some(id => id.startsWith('pro-glass')), false);
  assert.deepEqual(state.built.sort(), ['direct', 'glossy', 'specular']);
  assert.throws(() => pipelines.getDispatchOrder({ midPassIds: ['glass'] }), /absent/);
  await assert.rejects(pipelines.compilePass('glass'), /absent/);
  await assert.rejects(pipelines.compilePass('glassPrepare'), /absent/);
  await assert.rejects(pipelines.compilePass('glassExpand'), /absent/);
  await assert.rejects(pipelines.compilePass('glassLighting'), /absent/);
  await assert.rejects(pipelines.compilePass('glassCompose'), /absent/);
  assert.throws(() => pipelines.createGlassTransportResources(8, 8), /not ready/);
  const views = new Proxy({}, { get: (_, key) => key });
  const groups = pipelines.createProBufferBindGroups(views);
  assert.equal(Object.hasOwn(groups, 'glass'), false);
  assert.equal(Object.hasOwn(groups, 'specular'), true);
  assert.equal(Object.hasOwn(groups, 'glossy'), true);
  await pipelines.stopCompilation();
});

test('dry-world sky owner rejects a custom graph that omits the terminal atmosphere pass', async () => {
  const state = host({ deferredSky: true }), owner = await state.create({ worldGeometry: true, primaryWater: false });
  assert.throws(() => owner.getDispatchOrder({ midPassIds: ['specular'] }), /requires the atmosphere/);
  assert.deepEqual(Array.from(owner.getDispatchOrder({ midPassIds: ['specular', 'atmosphere'] })),
    ['trace', 'direct', 'specular', 'atmosphere', 'output']);
  await owner.stopCompilation();
});

test('default and explicit transmission preserve the entire existing pass family', async () => {
  for (const options of [{}, { primaryTransmission: true }]) {
    const state = host(), pipelines = await state.create(options);
    await pipelines.compileReflectionPasses();
    assert.equal(pipelines.hasReflectionPasses(), true);
    assert.deepEqual(Array.from(pipelines.reflectionPassOrder), ['glass', 'specular', 'glossy', 'indirect', 'atmosphere']);
    assert.equal(state.built.includes('glass'), true);
    assert.equal(state.modules.filter(id => id.startsWith('pro-glass')).length, 4);
    await pipelines.stopCompilation();
  }
});

test('world atmosphere is ready before reflections and changes only its declared input on publication', async () => {
  const blocked=gate();
  const state=host({pipelineWork:d=>d.label==='pro-glassExpand-pipeline'?blocked.promise:undefined});
  const owner=await state.create({worldGeometry:true});
  assert.ok(owner.corePassOrder.includes('atmosphere'));
  assert.equal(state.modules.filter(id=>id==='pro-atmosphere').length,1);
  assert.equal(owner.hasReflectionPasses(),false);
  const initial=owner.getDispatchPlan();
  assert.deepEqual(Array.from(initial.passes),['trace','direct','atmosphere','output']);
  assert.equal(initial.atmosphereInput,'litColor');
  const views=new Proxy({},{get:(_,name)=>name});
  const groups=owner.createProBufferBindGroups(views);
  assert.equal(groups.atmosphereDirect.entries.find(e=>e.binding===9).resource,'litColorView');
  assert.equal(groups.atmosphere.entries.find(e=>e.binding===9).resource,'fxTempView');
  assert.equal(groups.atmosphereDirect.entries.find(e=>e.binding===5).resource,'fxColorView');
  const publication=owner.compileReflectionPasses();await tick();
  assert.equal(owner.getDispatchPlan().atmosphereInput,'litColor');
  blocked.resolve();await publication;
  const ready=owner.getDispatchPlan();
  assert.equal(ready.atmosphereInput,'fxTemp');
  assert.equal(ready.passes.filter(id=>id==='atmosphere').length,1);
  assert.equal(state.modules.filter(id=>id==='pro-atmosphere').length,1,'reuse, never recompile after reflection publication');
  await owner.stopCompilation();
});

test('world base readiness fails on atmosphere compile failure; Lab has no new base compile',async()=>{
  const failed=host({failPipelineOnce:'pro-atmosphere-pipeline'});
  await assert.rejects(failed.create({worldGeometry:true}),/pipeline failure/);
  const lab=host(),owner=await lab.create({worldGeometry:false});
  assert.equal(owner.corePassOrder.includes('atmosphere'),false);
  assert.equal(lab.modules.includes('pro-atmosphere'),false);
  assert.deepEqual(Array.from(owner.getDispatchOrder()),['trace','direct','resolve','output']);
  await owner.stopCompilation();
});

test('malformed capability cannot silently prune transmission', async () => {
  for (const primaryTransmission of [null, 0, 1, 'false', {}, []]) {
    const state = host();
    await assert.rejects(state.create({ primaryTransmission }), /must be boolean/);
    assert.equal(state.modules.length, 0);
  }
});

test('opaque capability rejects incompatible later topology before any frame work', () => {
  const rhi = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const header = '      beginFrame(nextFrame, nextScene) {';
  assert.ok(rhi.includes(header));
  const start = rhi.indexOf(header) + header.length;
  const end = rhi.indexOf('        frame = localEmitterDemand ? {...nextFrame} : nextFrame;', start);
  assert.ok(start > 0 && end > start);
  const guard = new Function('nextFrame', 'primaryTransmission', 'disposed = false', 'encoder = null', 'worldGeometry = true', 'primaryWater = true', 'cloudTransport = true', 'orbitalGeometry = true', 'lineLightGeometry = true', 'localEmitterDemand = false', 'dryWaterSource = false', 'lazyCloudTransport = false', 'nextScene = undefined', rhi.slice(start, end));
  guard({ gravityBodyRadius: 0, waterBodies: [] }, false);
  assert.throws(() => guard({ gravityBodyRadius: 0 }, false, true), /disposed/);
  assert.throws(() => guard({ gravityBodyRadius: 0 }, false, false, {}), /unfinished/);
  for (const frame of [{}, { gravityBodyRadius: 6371000 }, { gravityBodyRadius: 0, waterBodies: [{}] }]) {
    assert.throws(() => guard(frame, false), /recreate the renderer/);
    guard(frame, true);
  }
});

test('browser derives capability from authored geometry and RHI forwards it', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const rhi = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  assert.match(app, /primaryTransmission: Boolean\(orbitalRing\) \|\| waterBodies\.length > 0/);
  assert.match(rhi, /createWebGPUProRenderPipelines\(device, \{[\s\S]*?primaryTransmission,/);
});

test('full-chain QA control is local-only and cannot remove required transmission', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const prefix = app.slice(app.indexOf('const precisionQAView ='), app.indexOf('const precisionQAFrameTimes ='));
  const expression = app.match(/primaryTransmission: ([^\n]+),/)[1];
  for (const [hostname, search, expectedForce] of [
    ['localhost', '?qa=lab-front&primaryTransmission=full', true],
    ['127.0.0.1', '?qa=lab-front&primaryTransmission=full', true],
    ['airengine.tech', '?qa=lab-front&primaryTransmission=full', false],
    ['localhost', '?primaryTransmission=full', false],
    ['localhost', '?qa=lab-front&primaryTransmission=off', false],
    ['localhost', '?qa=lab-front', false],
  ]) {
    const context = { URLSearchParams, location: { hostname, search } };
    vm.runInNewContext(prefix + '\nthis.forced = forcePrimaryTransmission;', context);
    assert.equal(context.forced, expectedForce, `${hostname}${search}`);
    for (const [orbitalRing, waterBodies, required] of [[null, [], false], [{}, [], true], [null, [{}], true]]) {
      const planned = vm.runInNewContext(expression, { orbitalRing, waterBodies, forcePrimaryTransmission: context.forced });
      assert.equal(planned, required || expectedForce);
    }
  }
});
