import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { attachPrimaryGlassDemandQA } from '../env/browser/primary-glass-demand-qa.mjs';
import {createCompilerAdmission} from './helpers/compiler-admission.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const usage = { STORAGE_BINDING: 8, TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16, COPY_SRC: 1, COPY_DST: 2 };
function setup({ enabled = true, search = '' } = {}) {
  const events = [], buffers = [], textures = [], owners = [], prepared = [];
  const device = { limits: {}, createBuffer(descriptor) {
    const data = new ArrayBuffer(descriptor.mappedAtCreation ? descriptor.size : 0);
    const b = { descriptor, destroys: 0, getMappedRange: () => data, unmap() {}, destroy() { this.destroys++; } };
    buffers.push(b); return b;
  }, createTexture(descriptor) {
    const t = { descriptor, destroys: 0, createView() { return { texture: t }; }, destroy() { this.destroys++; } };
    textures.push(t); return t;
  }, createBindGroup: descriptor => descriptor };
  const stages = ['prepare', 'expand', 'local', 'solar', 'compose'].map((id, i) => ({ id, readonly: i === 4, workgroupsZ: 1 }));
  const runtime = { classifier: {}, finalizer: {} };
  const context = { window: { EnginePrimaryGlassDemand: { create(options) {
    const owner = { options, begins: 0, disposals: 0,
      beginFrame() { this.begins++; }, dispose() { this.disposals++; },
      prepare(options) {
        events.push(['prepare-demand']); prepared.push(options);
        return { dispatch(pass, tile, depth) {
          events.push(['token', tile, depth]); pass.dispatchWorkgroupsIndirect('indirect-owned-by-demand', tile * 12);
        }, finish() { events.push(['finish']); } };
      } };
    owners.push(owner); return owner;
  } } }, URLSearchParams, location: { search }, GPUTextureUsage: usage,
    GPUBufferUsage: { STORAGE: 128, UNIFORM: 64 } };
  vm.createContext(context);
  for (const file of ['glass-transport-plan.js', 'webgpu-glass-transport.js', 'webgpu-frame-targets.js'])
    vm.runInContext(read('rhi/' + file), context);
  const api = context.window.EngineWebGPUGlassTransport;
  const transport = (overrides = {}) => api.createWebGPUTransport({ device, layouts: { write: 'write', read: 'read' },
    recordStride: 1104, targetWidth: 514, targetHeight: 129, stages, label: 'glass', ...overrides });
  const canonical = ['trace', 'direct', 'glass', 'specular', 'atmosphere', 'output'];
  const pipelines = {
    primaryGlassDemandRuntime: enabled ? runtime : null, primaryGlassDemandWater: false,
    pipelines: Object.fromEntries([...canonical, ...stages.map(s => s.id)].map(id => [id, id])),
    getDispatchPlan: () => ({ passes: canonical, atmosphereInput: 'fxTemp' }),
    createGlassTransportResources: () => transport(),
    createDirectTransportResources: () => ({ beginFrame() {}, dispose() {}, encode() { events.push(['direct']); } }),
    createSpecularTransportResources: () => ({ beginFrame() {}, dispose() {}, encode() { events.push(['specular']); } }),
  };
  const targets = context.window.EngineWebGPUFrameTargets.createWebGPUFrameTargets({ device,
    context: { getCurrentTexture: () => ({ createView: () => ({}) }) }, canvas: { width: 514, height: 129 },
    sceneFormat: 'rgba16float', postBindGroupLayout: {}, tileBindGroupLayout: {}, blitBindGroupLayout: {},
    blitSampler: {}, postUniformBuffers: [{}, {}], blitUniformBuffer: {} });
  targets.ensurePostTextures(514, 129);
  return { events, buffers, textures, owners, prepared, device, context, stages, pipelines, targets, transport };
}

function encoder(events, fail) {
  let open = false;
  return { beginComputePass({ label }) {
    if (fail === 'begin') throw Error('begin failure');
    assert.equal(open, false); open = true; events.push(['begin', label]);
    let pipeline, group2, offset;
    return { setPipeline(value) { if (fail === 'pipeline') throw Error('pipeline failure'); pipeline = value; },
      setBindGroup(index, value, dynamic) {
        if (fail === 'bind') throw Error('bind failure');
        if (index === 2) { group2 = value; offset = dynamic[0]; }
      },
      dispatchWorkgroups(...grid) { events.push(['direct-dispatch', pipeline, ...grid]); },
      dispatchWorkgroupsIndirect(buffer, indirectOffset) {
        if (fail === 'dispatch') throw Error('dispatch failure');
        events.push(['indirect-dispatch', pipeline, group2.layout, offset, buffer, indirectOffset]);
      },
      end() { assert.equal(open, true); open = false; events.push(['end', label]); if (fail === 'end') throw Error('end failure'); },
    };
  }, copyTextureToTexture() { assert.fail('Unexpected copy'); } };
}
const groups = { trace: {}, glass: {}, specular: {}, atmosphere: {}, atmosphereGlass: {}, output: {} };

test('primary surface encoding precedes observation and lighting for each eye', () => {
  const m = setup({ enabled: false }), e = encoder(m.events);
  for (const x of [0, 257]) {
    m.targets.nextViewSlot(2);
    let encoded = 0, observed = 0;
    m.targets.dispatchProRender(e, m.pipelines, {}, groups, {
      viewWidth: 257, viewHeight: 129, viewOffsetX: x,
      encodePrimarySurfaces(input) {
        assert.deepEqual(m.events.at(-1), ['end', 'pro-trace']);
        assert.equal(input.encoder, e);
        const views = m.targets.getProBufferViews();
        assert.equal(input.hitView, views.gbufHit0View);
        assert.equal(input.albedoView, views.gbufHit1View);
        assert.equal(input.materialView, views.gbufHit2View);
        assert.deepEqual({ ...input.viewport }, { x, y: 0, width: 257, height: 129 });
        assert.deepEqual([input.targetWidth, input.targetHeight], [514, 129]);
        encoded++; m.events.push(['primary-surfaces']);
      },
      afterPrimaryTrace() {
        assert.deepEqual(m.events.at(-1), ['primary-surfaces']); observed++;
      },
    });
    assert.equal(encoded, 1); assert.equal(observed, 1);
  }
  m.targets.dispatchProRender(e, m.pipelines, {}, groups, {
    outputOnly: true, encodePrimarySurfaces() { assert.fail('Output cannot rewrite primary material'); },
  });
  m.targets.dispose();
});

test('failed primary producer stops consumers instead of lighting incomplete material', () => {
  const m = setup({ enabled: false }); m.targets.nextViewSlot(2);
  assert.throws(() => m.targets.dispatchProRender(encoder(m.events), m.pipelines, {}, groups, {
    encodePrimarySurfaces() { throw Error('Primary upload unavailable'); },
    afterPrimaryTrace() { assert.fail('No observation of a failed producer'); },
  }), /Primary upload unavailable/);
  assert.equal(m.events.some(e => e[0] === 'direct'), false);
  m.targets.dispose();
});

test('async primary producer aborts the frame before observers or lighting', () => {
  const m = setup({ enabled: false }); m.targets.nextViewSlot(2);
  assert.throws(() => m.targets.dispatchProRender(encoder(m.events), m.pipelines, {}, groups, {
    encodePrimarySurfaces() { return Promise.reject(Error('Not ready')); },
    afterPrimaryTrace() { assert.fail('Cannot observe asynchronous material'); },
  }), /synchronously/);
  assert.equal(m.events.some(e => e[0] === 'direct'), false);
  m.targets.dispose();
});

test('RHI forwards each view and a detached uniform snapshot to explicit primary encoder', () => {
  const text = read('rhi/webgpu.js');
  assert.match(text, /primarySurfaceEncoder = null/);
  assert.match(text, /typeof primarySurfaceEncoder !== 'function'/);
  const start = text.indexOf('encodePrimarySurfaces: primarySurfaceEncoder ||');
  const end = text.indexOf('afterPrimaryTrace:', start);
  assert.ok(start > 0 && end > start);
  const uniforms = new Float32Array([1, 2, 3]), calls = [], copies = [];
  const snapshot = {}, depth = {};
  const context = { primarySurfaceEncoder: input => { calls.push(input); input.uniforms[0] = 99; },
    viewSlot: 1, view: {}, frame: {}, uniformData: uniforms, primarySurfaces: [],
    targets: { state: { characterDepthView: depth }, copyMetricDepthForCharacter(encoder) {
      assert.equal(calls.length, 0, 'Snapshot must precede material writes');
      copies.push(encoder); return snapshot;
    } } };
  vm.createContext(context);
  const options = vm.runInContext(`({${text.slice(start, end)}})`, context);
  const input = { encoder: {}, hitView: {}, viewport: { x: 257 } };
  options.encodePrimarySurfaces(input);
  assert.equal(calls.length, 1); assert.equal(calls[0].encoder, input.encoder);
  assert.equal(calls[0].viewSlot, 1); assert.equal(calls[0].view, context.view);
  assert.equal(calls[0].frame, context.frame); assert.equal(uniforms[0], 1);
  assert.deepEqual(copies, [input.encoder]);
  assert.equal(calls[0].sceneHitView, snapshot); assert.notEqual(snapshot, input.hitView);
  assert.equal(calls[0].depthView, depth);
  context.primarySurfaceEncoder = null;
  assert.equal(vm.runInContext(`({${text.slice(start, end)}})`, context).encodePrimarySurfaces, undefined);
  assert.equal(copies.length, 1, 'Disabled producer performs no extra depth copy');
});

test('preparation observation sees each current primary view after Trace ends and before transport/raster', () => {
  const m = setup({enabled:false}), e = encoder(m.events);
  for (const viewOffsetX of [0,257]) {
    m.targets.nextViewSlot(2);
    let observations = 0;
    m.targets.dispatchProRender(e,m.pipelines,{},groups,{viewWidth:257,viewHeight:129,viewOffsetX,
      afterPrimaryTrace(value) {
        observations++;
        assert.deepEqual(m.events.at(-1),['end','pro-trace']);
        assert.equal(value.hit0,m.targets.getProBufferViews().gbufHit0View);
        assert.equal(value.hit2,m.targets.getProBufferViews().gbufHit2View);
        assert.deepEqual([value.targetWidth,value.targetHeight,value.viewWidth,value.viewHeight,value.viewOffsetX],
          [514,129,257,129,viewOffsetX]);
        m.events.push(['observe']);
      }});
    assert.equal(observations,1);
  }
  assert.ok(m.events.findIndex(x=>x[0]==='observe') < m.events.findIndex(x=>x[0]==='direct'));
  m.targets.dispatchProRender(e,m.pipelines,{},groups,{outputOnly:true,afterPrimaryTrace(){assert.fail('Output has no new primary geometry');}});
  m.targets.dispose();
});

test('disabled runtime does not create a demand owner or indirect work', () => {
  const m = setup({ enabled: false }); m.targets.nextViewSlot(2);
  m.targets.dispatchProRender(encoder(m.events), m.pipelines, {}, groups);
  assert.equal(m.owners.length, 0); assert.equal(m.prepared.length, 0);
  assert.ok(m.events.some(e => e[0] === 'direct-dispatch' && e[1] === 'prepare'));
  assert.ok(!m.events.some(e => e[0] === 'indirect-dispatch'));
  m.targets.dispose();
});

test('canonical Specular plan pairs same-view inputs/slot/offset with transport callback', () => {
  const m = setup(), e = encoder(m.events), scene = {};
  for (const offset of [0, 257]) {
    const slot = m.targets.nextViewSlot(2);
    m.targets.dispatchProRender(e, m.pipelines, scene, groups, { viewOffsetX: offset, viewWidth: 257, viewHeight: 129 });
    const p = m.prepared.at(-1), views = m.targets.getProBufferViews();
    assert.equal(p.encoder, e); assert.equal(p.slot, slot); assert.equal(p.viewOffsetX, offset);
    assert.equal(p.hit0, views.gbufHit0View); assert.equal(p.hit2, views.gbufHit2View);
    assert.equal(p.plan.width, 257); assert.equal(p.plan.height, 129); assert.equal(p.plan.tiles.length, 6);
  }
  assert.equal(m.owners.length, 1); assert.equal(m.owners[0].options.runtime, m.pipelines.primaryGlassDemandRuntime);
  assert.equal(m.owners[0].options.targetWidth, 514); assert.equal(m.owners[0].options.waterEnabled, false);
  assert.equal(m.events.filter(e => e[0] === 'token').length, 60);
  m.targets.beginFrame({ renderWidth: 514, renderHeight: 129 }); assert.equal(m.owners[0].begins, 1);
  m.targets.ensurePostTextures(515, 129); assert.equal(m.owners[0].disposals, 1);
  m.targets.dispose(); assert.equal(m.owners[0].disposals, 1);
});

test('Specular OFF, explicit mid-plans and outputOnly never admit demand classification', () => {
  for (const [passes, options] of [
    [['trace', 'direct', 'glass', 'atmosphere', 'output'], {}],
    [['trace', 'direct', 'glass', 'specular', 'atmosphere', 'output'], { midPassIds: ['glass', 'specular', 'atmosphere'] }],
    [['trace', 'direct', 'glass', 'specular', 'atmosphere', 'output'], { outputOnly: true }],
  ]) {
    const m = setup(); m.pipelines.getDispatchPlan = () => ({ passes, atmosphereInput: 'fxScratch' });
    m.targets.dispatchProRender(encoder(m.events), m.pipelines, {}, groups, options);
    assert.equal(m.owners.length, 0); assert.equal(m.prepared.length, 0);
    if (!options.outputOnly) assert.ok(m.events.some(e => e[0] === 'direct-dispatch' && e[1] === 'compose'));
    m.targets.dispose();
  }
});

test('successive ON, Specular OFF, disabled admission and ON frames reset and reuse one owner', () => {
  const m = setup(), preparedRuntime = m.pipelines.primaryGlassDemandRuntime;
  const views = m.targets.getProBufferViews();
  const states = [
    { specular: true, enabled: true, admitted: true },
    { specular: false, enabled: true, admitted: false },
    { specular: true, enabled: false, admitted: false },
    { specular: true, enabled: true, admitted: true },
  ];
  let firstOwner;
  for (const [index, state] of states.entries()) {
    m.pipelines.primaryGlassDemandRuntime = state.enabled ? preparedRuntime : null;
    m.pipelines.getDispatchPlan = () => ({
      passes: ['trace', 'direct', 'glass', ...(state.specular ? ['specular'] : []), 'atmosphere', 'output'],
      atmosphereInput: state.specular ? 'fxTemp' : 'fxScratch',
    });
    m.targets.beginFrame({ renderWidth: 514, renderHeight: 129 });
    const slot = m.targets.nextViewSlot(2), before = m.prepared.length, start = m.events.length;
    assert.equal(slot, 0, 'Each new frame must restart view slots');
    const e = encoder(m.events);
    m.targets.dispatchProRender(e, m.pipelines, {}, groups, { viewWidth: 257, viewHeight: 129, viewOffsetX: 0 });
    assert.equal(m.prepared.length - before, Number(state.admitted));
    const frameEvents = m.events.slice(start);
    assert.equal(frameEvents.filter(event => event[0] === 'token').length, state.admitted ? 30 : 0);
    if (!state.admitted) assert.equal(frameEvents.filter(event => event[0] === 'direct-dispatch' && event[1] === 'compose').length, 6);
    assert.equal(m.owners.length, 1); firstOwner ??= m.owners[0];
    assert.equal(m.owners[0], firstOwner); assert.equal(firstOwner.begins, index);
    assert.equal(firstOwner.disposals, 0); assert.equal(firstOwner.options.runtime, preparedRuntime);
    assert.equal(views.gbufHit0View.texture.destroys, 0); assert.equal(views.gbufHit2View.texture.destroys, 0);
    if (state.admitted) {
      const prepared = m.prepared.at(-1);
      assert.equal(prepared.slot, slot); assert.equal(prepared.encoder, e);
      assert.equal(prepared.hit0, views.gbufHit0View); assert.equal(prepared.hit2, views.gbufHit2View);
    }
    if (index === states.length - 1) {
      assert.equal(m.targets.nextViewSlot(2), 1);
      m.targets.dispatchProRender(e, m.pipelines, {}, groups, { viewWidth: 257, viewHeight: 129, viewOffsetX: 257 });
      assert.equal(m.prepared.at(-1).slot, 1); assert.equal(m.prepared.at(-1).viewOffsetX, 257);
      assert.equal(m.owners.length, 1);
    }
  }
  assert.deepEqual(m.prepared.map(p => p.slot), [0, 0, 1]);
  m.targets.dispose(); m.targets.dispose(); assert.equal(firstOwner.disposals, 1);
});

test('odd resize retires the owner and binds only replacement targets with exact new dimensions', () => {
  const m = setup();
  // Use the real transport with the dimensions passed by actual frame targets,
  // rather than setup's fixed-size convenience factory.
  m.pipelines.createGlassTransportResources = (targetWidth, targetHeight) => m.transport({ targetWidth, targetHeight });
  const submit = (width, height) => {
    m.targets.beginFrame({ renderWidth: width, renderHeight: height });
    assert.equal(m.targets.nextViewSlot(2), 0);
    m.targets.dispatchProRender(encoder(m.events), m.pipelines, {}, groups, { viewWidth: width, viewHeight: height });
    const p = m.prepared.at(-1), current = m.targets.getProBufferViews();
    assert.equal(p.slot, 0); assert.equal(p.plan.width, width); assert.equal(p.plan.height, height);
    assert.equal(p.hit0, current.gbufHit0View); assert.equal(p.hit2, current.gbufHit2View);
    assert.equal(p.hit0.texture.destroys, 0); assert.equal(p.hit2.texture.destroys, 0);
    return p;
  };
  const old = submit(514, 129), oldOwner = m.owners[0];
  const next = submit(515, 131), nextOwner = m.owners[1];
  assert.equal(oldOwner.disposals, 1); assert.equal(nextOwner.disposals, 0);
  assert.notEqual(oldOwner, nextOwner); assert.equal(m.owners.length, 2);
  assert.equal(nextOwner.options.targetWidth, 515); assert.equal(nextOwner.options.targetHeight, 131);
  assert.notEqual(old.hit0, next.hit0); assert.notEqual(old.hit2, next.hit2);
  assert.equal(old.hit0.texture.destroys, 1); assert.equal(old.hit2.texture.destroys, 1);
  assert.equal(next.plan.tiles.at(-1).width, 3); assert.equal(next.plan.tiles.at(-1).height, 3);
  submit(515, 131); assert.equal(m.owners.length, 2); assert.equal(nextOwner.begins, 1);
  m.targets.dispose();
  assert.ok(m.textures.every(texture => texture.destroys === 1));
  // GPUTexture.destroy is itself idempotent; the owner/transport must retire
  // only once even if frame-target disposal revisits its texture handles.
  m.targets.dispose();
  assert.equal(oldOwner.disposals, 1); assert.equal(nextOwner.disposals, 1);
  assert.ok(m.buffers.every(buffer => buffer.destroys === 1));
});

test('actual transport prepares before any pass and preserves tile/stage/offset ownership', () => {
  for (const search of ['', '?framePerf=1&gpuPassPerf=1&gpuStagePerf=glass']) {
    const m = setup({ search }), t = m.transport(), events = [], e = encoder(events), indirect = {};
    let selectedPlan, finishes = 0;
    t.encode(e, m.pipelines.pipelines, {}, {}, 257, 129, 0, { prepareIndirect(plan) {
      assert.equal(events.length, 0); selectedPlan = plan; events.push(['prepared']);
      return { dispatch(pass, tile, depth) { assert.equal(depth, 1); pass.dispatchWorkgroupsIndirect(indirect, tile * 12); },
        finish() { finishes++; events.push(['finished']); } };
    } });
    const expected = Array.from(selectedPlan.tiles).flatMap((tile, i) => m.stages.map(stage =>
      [stage.id, stage.readonly ? 'read' : 'write', tile.dynamicOffset, indirect, i * 12]));
    assert.deepEqual(events.filter(e => e[0] === 'indirect-dispatch').map(e => e.slice(1)), expected);
    assert.equal(finishes, 1); assert.equal(events.at(-1)[0], 'finished');
    assert.equal(events.filter(e => e[0] === 'begin').length, search ? 30 : 1);
    t.dispose(); m.targets.dispose(); assert.ok(m.buffers.every(b => b.destroys === 1));
    assert.ok(m.textures.every(texture => texture.destroys === 1));
  }
});

test('unprepared multi-Z schedules retain original dispatches without preparing an indirect token', () => {
  const m = setup(), t = m.transport({ stages: [{ id: 'prepare' }, { id: 'solar', workgroupsZ: 3 }] });
  const events = [];
  t.encode(encoder(events), m.pipelines.pipelines, {}, {}, 257, 129, 0,
    { prepareIndirect() { assert.fail('Multi-Z graph invoked demand preparation'); } });
  assert.equal(events.filter(e => e[0] === 'direct-dispatch').length, 12);
  assert.equal(events.filter(e => e[0] === 'direct-dispatch' && e[1] === 'solar').every(e => e.at(-1) === 3), true);
  assert.throws(() => t.encode(encoder([]), {}, {}, {}, 257, 129, 0, { prepareIndirect: true }), /function/);
  t.dispose(); m.targets.dispose();
});

test('prepared depth banks preserve the real Z=1/3/12 stage schedule and tile order', () => {
  const m = setup(), stages = [{ id: 'prepare' }, { id: 'dry', workgroupsZ: 3 }, { id: 'full', workgroupsZ: 12 }];
  const t = m.transport({ stages }), calls = []; let count, finished = 0;
  t.encode(encoder([]), m.pipelines.pipelines, {}, {}, 257, 129, 0, {
    indirectDepths: [1, 3, 12], prepareIndirect(plan) {
      count = plan.tiles.length;
      return { dispatch(_pass, index, depth) { calls.push([index, depth]); }, finish() { finished++; } };
    },
  });
  assert.deepEqual(calls, Array.from({ length: count }, (_, i) => [1, 3, 12].map(z => [i, z])).flat());
  assert.equal(finished, 1);
  for (const indirectDepths of [[], [1, 1], [0], [1.5], Array(2), [1, 100000]]) {
    assert.throws(() => t.encode(encoder([]), {}, {}, {}, 257, 129, 0, {
      indirectDepths, prepareIndirect() { assert.fail('Invalid banks prepared'); },
    }), /depth banks/);
  }
  t.dispose(); m.targets.dispose();
});

for (const failure of ['begin', 'pipeline', 'bind', 'dispatch', 'end']) {
  test('transport finishes acquired token on ' + failure + ' failure', () => {
    const m = setup(), t = m.transport(); let finishes = 0;
    assert.throws(() => t.encode(encoder([], failure), m.pipelines.pipelines, {}, {}, 257, 129, 0,
      { prepareIndirect: () => ({ dispatch(pass) { pass.dispatchWorkgroupsIndirect({}, 0); }, finish() { finishes++; } }) }), /failure/);
    assert.equal(finishes, 1, 'Acquired token leaked on ' + failure);
    t.dispose(); m.targets.dispose();
  });
}

test('capability defaults false and production validation rejects ambiguous/unsupported admission', () => {
  for (const path of ['rhi/webgpu.js', 'rhi/webgpu-pro-pipelines.js']) {
    const text = read(path); assert.match(text, /primaryGlassDemand = false/);
    const guard = text.match(/if \(typeof primaryGlassDemand[^\n]+/)[0];
    const validate = new Function('primaryGlassDemand', 'primaryTransmission', guard);
    for (const value of [0, 1, null, {}, 'true']) assert.throws(() => validate(value, true), /capability/);
    validate(false, false); validate(true, true); assert.throws(() => validate(true, false), /capability/);
  }
  const app = read('env/browser/app.js');
  const precisionExpr = app.match(/const precisionQA = ([\s\S]*?);/)[1];
  const flagExpr = app.match(/primaryGlassDemand: ([^\n]+),/)[1];
  const admit = new Function('location', 'framePerfEnabled', 'URLSearchParams',
    `const precisionQAView=new URLSearchParams(location.search).get('qa');const precisionQA=${precisionExpr};return ${flagExpr};`);
  for (const hostname of ['localhost', '127.0.0.1', '[::1]', 'example.com']) for (const perf of [false, true])
    assert.equal(admit({ hostname, search: '?qa=planet-shadows&primaryGlassDemand=1' }, perf, URLSearchParams), hostname !== 'example.com' && perf);
  assert.equal(admit({ hostname: 'localhost', search: '?primaryGlassDemand=1' }, true, URLSearchParams), false);
});

test('actual pipeline preparation waits for serial core and preserves cancellation/disabled behavior', async () => {
  const text = read('rhi/webgpu-pro-pipelines.js'), start = text.indexOf('    let primaryGlassDemandRuntime = null;');
  const end = text.indexOf('    const requiredCloudPasses', start); assert.ok(start > 0 && end > start);
  const fragment = text.slice(start, end);
  for (const enabled of [false, true]) {
    let release, prepares = 0, args;
    const core = new Promise(resolve => release = resolve), device = {}, pipelineCache = {}, signal = new AbortController();
    const compilerAdmission=createCompilerAdmission({canStartBackground:()=>true,assertOpen(){}});
    const coreWork=compilerAdmission.enqueue(()=>core);
    const context = { primaryGlassDemand: enabled, compilerAdmission, device, pipelineCache,
      compilationStopped: false, signal: signal.signal, ray: { createRayProGBufferCommonWGSL: () => 'canonical decoder source' },
      window: { EngineWgslModuleSelector: { functionRange() {} }, EnginePrimaryGlassDemand: {
        async prepare(options) { prepares++; args = options; return 'prepared-runtime'; } } },
      reportStage: (_label, work) => work() };
    vm.createContext(context);
    const result = vm.runInContext(`(async()=>{${fragment}\nreturn primaryGlassDemandRuntime;})()`, context);
    await Promise.resolve(); assert.equal(prepares, 0); release();
    assert.equal(await result, enabled ? 'prepared-runtime' : null); assert.equal(prepares, Number(enabled));
    await coreWork;await compilerAdmission.whenIdle();
    if (enabled) {
      assert.equal(args.device, device); assert.equal(args.pipelineCache, pipelineCache);
      assert.equal(args.source, 'canonical decoder source'); args.assertOpen();
      context.compilationStopped = true; assert.throws(() => args.assertOpen(), /disposed/);
      context.compilationStopped = false; signal.abort(); assert.throws(() => args.assertOpen());
    }
  }
});

test('actual prepared-runtime accessor toggles the same pipelines without recompilation or enabling absent capability', async () => {
  const text = read('rhi/webgpu-pro-pipelines.js');
  const start = text.indexOf('    let primaryGlassDemandRuntime = null;');
  const end = text.indexOf('    const requiredCloudPasses', start);
  const accessorStart = text.indexOf('      get primaryGlassDemandRuntime()');
  const accessorEnd = text.indexOf('      primaryGlassDemandWater:', accessorStart);
  assert.ok(accessorStart > end && accessorEnd > accessorStart);
  const prepared = Object.freeze({ classifier: {}, finalizer: {} });
  for (const capability of [false, true]) {
    let prepares = 0;
    const context = { primaryGlassDemand: capability,
      compilerAdmission:createCompilerAdmission({canStartBackground:()=>true,assertOpen(){}}), compilationStopped: false,
      device: {}, pipelineCache: {}, ray: { createRayProGBufferCommonWGSL: () => 'canonical' },
      signal: new AbortController().signal, reportStage: (_label, work) => work(),
      window: { EngineWgslModuleSelector: { functionRange() {} }, EnginePrimaryGlassDemand: {
        async prepare() { prepares++; return prepared; } } } };
    vm.createContext(context);
    const controls = await vm.runInContext(`(async()=>{${text.slice(start, end)}
      return {${text.slice(accessorStart, accessorEnd)}};})()`, context);
    assert.equal(controls.primaryGlassDemandRuntime, capability ? prepared : null);
    assert.equal(Object.getOwnPropertyDescriptor(controls, 'primaryGlassDemandRuntime').set, undefined);
    for (const bad of [null, 0, 1, 'true', {}]) assert.throws(() => controls.setPrimaryGlassDemandEnabled(bad), /not prepared/);
    controls.setPrimaryGlassDemandEnabled(false); controls.setPrimaryGlassDemandEnabled(false);
    assert.equal(controls.primaryGlassDemandRuntime, null);
    if (capability) {
      controls.setPrimaryGlassDemandEnabled(true); assert.equal(controls.primaryGlassDemandRuntime, prepared);
      controls.setPrimaryGlassDemandEnabled(false); controls.setPrimaryGlassDemandEnabled(true);
      assert.equal(controls.primaryGlassDemandRuntime.classifier, prepared.classifier);
      assert.equal(controls.primaryGlassDemandRuntime.finalizer, prepared.finalizer);
    } else assert.throws(() => controls.setPrimaryGlassDemandEnabled(true), /not prepared/);
    assert.equal(prepares, Number(capability));
    context.compilationStopped = true;
    assert.throws(() => controls.setPrimaryGlassDemandEnabled(false), /disposed/);
  }
});

function qaDocument() {
  const created = [], attached = [];
  return { created, attached, body: { append(node) { attached.push(node); } },
    createElement(tag) {
      const node = Object.assign(new EventTarget(), { tag, style: {}, children: [], removed: 0,
        append(...children) { this.children.push(...children); },
        remove() { this.removed++; const at = attached.indexOf(this); if (at >= 0) attached.splice(at, 1); } });
      created.push(node); return node;
    } };
}

test('actual QA module toggles OFF/ON, rolls back failed changes and removes UI/listeners on abort', t => {
  const doc = qaDocument(), lifetime = new AbortController(), calls = [], errors = [];
  let fail = false;
  t.mock.method(console, 'error', error => errors.push(error));
  attachPrimaryGlassDemandQA({ document: doc, signal: lifetime.signal,
    rhi: { setPrimaryGlassDemandEnabled(enabled) { calls.push(enabled); if (fail) throw Error('injected toggle failure'); } } });
  assert.equal(doc.attached.length, 1); assert.equal(doc.created.length, 2);
  const [label, input] = doc.created;
  assert.equal(input.type, 'checkbox'); assert.equal(input.checked, true);
  assert.equal(label.children[0], input); assert.deepEqual(calls, []);
  input.checked = false; input.dispatchEvent(new Event('change'));
  input.checked = true; input.dispatchEvent(new Event('change'));
  assert.deepEqual(calls, [false, true]);
  fail = true; input.checked = false; input.dispatchEvent(new Event('change'));
  assert.equal(input.checked, true); assert.match(errors[0].message, /injected toggle failure/);
  fail = false; input.checked = false; input.dispatchEvent(new Event('change'));
  fail = true; input.checked = true; input.dispatchEvent(new Event('change'));
  assert.equal(input.checked, false); assert.equal(errors.length, 2);
  const count = calls.length;
  lifetime.abort(); lifetime.abort(); assert.equal(label.removed, 1); assert.equal(doc.attached.length, 0);
  input.checked = true; input.dispatchEvent(new Event('change')); assert.equal(calls.length, count);
});

test('already-aborted QA attaches nothing; app setup remains precision/profile/flag gated', () => {
  const doc = qaDocument(), lifetime = new AbortController(); lifetime.abort();
  attachPrimaryGlassDemandQA({ document: doc, signal: lifetime.signal,
    rhi: { setPrimaryGlassDemandEnabled() { assert.fail('Retired QA changed renderer'); } } });
  assert.equal(doc.created.length, 0); assert.equal(doc.attached.length, 0);
  const app = read('env/browser/app.js');
  const setupStart = app.indexOf('function setupPrecisionQA() {');
  const setup = app.slice(setupStart, app.indexOf('// A local-only', setupStart));
  assert.match(setup, /if \(framePerfEnabled && new URLSearchParams\(location.search\).get\('primaryGlassDemand'\) === '1'\)/);
  assert.match(setup, /attach\(\{ rhi, signal: sceneLifetime.signal \}\)/);
  assert.match(app, /if \(precisionQA\) \{\s*await bootRunStep\([^\n]+rhi.ensureReflectionPasses[^\n]+\n\s*setupPrecisionQA\(\)/);
});

test('RHI toggle forwards to the prepared owner control without changing shader/source state', () => {
  const rhi = read('rhi/webgpu.js');
  const method = rhi.match(/setPrimaryGlassDemandEnabled\(enabled\) \{[^\n]+\}/)[0];
  const calls = [], originalSource = Object.freeze({ code: 'unchanged canonical shaders' });
  const controls = vm.runInNewContext(`({${method}})`, { proPipelines: {
    source: originalSource,
    setPrimaryGlassDemandEnabled(enabled) { calls.push(enabled); if (typeof enabled !== 'boolean') throw Error('strict boolean'); },
  } });
  controls.setPrimaryGlassDemandEnabled(false); controls.setPrimaryGlassDemandEnabled(true);
  assert.throws(() => controls.setPrimaryGlassDemandEnabled(1), /strict boolean/);
  assert.deepEqual(calls, [false, true, 1]); assert.equal(originalSource.code, 'unchanged canonical shaders');
  assert.doesNotMatch(method, /writeBuffer|createShaderModule|compilePass|\.source\s*=/);
});
