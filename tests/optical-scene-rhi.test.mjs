import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { snapshotOpticalFrameInput } from '../engine/render/optical-frame-input.mjs';
import { planOpticalLiveView } from '../engine/render/optical-live-plan.mjs';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const methods = source.slice(source.indexOf('      prepareOpticalView('), source.indexOf('      prepareOpticalCharacterInputs('));
const abort = source.slice(source.indexOf('    function abortOpticalView()'), source.indexOf('    function abortOpticalCharacterInputs()'));
const abortFrame = source.slice(source.indexOf('      abortFrame() {'), source.indexOf('      dispose() {', source.indexOf('      abortFrame() {')));
const draw = source.slice(source.indexOf('        if (frame.opticalFrameRequested === true) {'), source.indexOf('\n        {\n          if (!proBufferBindGroups)', source.indexOf('        if (frame.opticalFrameRequested === true) {')));
const submitStart = source.indexOf('        try { device.queue.submit([encoder.finish()]);');
const submit = source.slice(submitStart, source.indexOf('        if (dofHistory?.frameOpen) dofHistory.afterSubmit();', submitStart));
assert.ok(methods.length > 100 && abort.length > 50 && draw.length > 100 && submit.length > 100);
const input = () => ({ pose: { generation: 1 },
  frame: { generation: 1, viewId: 'mono', sceneEpoch: 1, opticsEpoch: 1, transportEpoch: 1, originEpoch: 1 },
  sequence: { sampleIndex: 0, count: 64, seed: 0 }, staticWorld: true, spheres: true,
  reactivePlan: { frameBytes: new Uint8Array(new Uint32Array([0, 0, 17, 9, 0, 0, 1, 6]).buffer), tileBytes: new Uint32Array(6) } });
function fixture() {
  const events = [], encodings = [], views = []; let failSubmit = false, ready = true, validation = null;
  const device = { pushErrorScope() { events.push('scope:push'); }, popErrorScope() { events.push('scope:pop'); return Promise.resolve(validation); },
    queue: { submit() { events.push('submit'); if (failSubmit) throw Error('submit failed'); } } };
  const context = { device, disposed: false, encoder: null, frame: null,
    localFogPass: null,
    staticSunPass:null,staticSunPreparation:null,staticSunSnapshot:null,grassPass:null,grassCover:null,
    opticalView: null, opticalViewSpec: null, opticalViewJob: null, opticalFrameInput: null,
    opticalViewTicket: null, opticalValidationOpen: false, opticalCharacterTicket: null,
    frameSubmitted: false,
    opticalScenePublished: false,
    opticalCharacterInputs: { getStatus: () => ({ ready: true }) },
    forceGlossy: false, forceIndirect: false,
    viewSlot: 0, viewWidth: 17, viewHeight: 9, glossyRequested: false,
    uniformData: new Float32Array([17, 9, 0]), proSceneBindGroups: [{}],
    targets: { state: { targetWidth: 17, targetHeight: 9 }, getOpticalOutputTargets() { return { scene: {}, focus: {} }; },
      markViewDrawn() { events.push('drawn'); } },
    window: { EngineOpticalFrameInput: { snapshot: snapshotOpticalFrameInput } },
    proPipelines: { createOpticalViewResources(spec) {
      const view = { spec, prepare: async () => (events.push('prepare:view'), ready),
        getStatus: () => ({ ready, closed: view.closed === true }),
        async dispose() { events.push('dispose:view'); view.closed = true; },
        encode(value) { encodings.push(value); return { output: {},
          discard() { events.push('discard:view'); }, afterSubmit(promise) { events.push('retire:view'); return promise.then(error => { if (error) throw error; }); } }; } };
      views.push(view); return view;
    } },
    abortOpticalCharacterInputs() { events.push('discard:character'); }, abortTransmissionSample() {},
    gpuTimer: null, refitPending: false, refitPublication: null, refitPass: null, refitStatusMonitor: null,
    exposureMeter: null, characterPass: null, dofOwner: null, dofHistory: null,
    console: { error() { events.push('error'); } },
  };
  const api = vm.runInNewContext(`(() => { ${abort} return { ${methods} ${abortFrame}
    prepareOpticalCharacterInputs({enabled}) { events.push('prepare:character:' + enabled); return Promise.resolve(enabled); },
    stageOpticalCharacterSnapshot(pose, policy) { events.push('stage:character'); return { previousGeometryBuffer:{},guidePolicyBuffer:{} }; },
    dispatch() { ${draw} }, submit() { ${submit} }, abortOpticalView,
  }; })()`, Object.assign(context, { events }));
  const begin = () => { context.encoder = { finish() { return {}; } }; context.opticalScenePublished = true; context.frame = { skipSceneRender: false,
    opticalFrameRequested: true, characterInRayScene: true, characterCapsuleCount: -1, characterCapsuleOffset: 8, enableReflections: 1 }; };
  return { api, context, events, encodings, views, begin,
    failSubmit() { failSubmit = true; }, failValidation() { validation = Error('GPU rejected'); },
    lose() { ready = false; if (views[0]) views[0].closed = true; } };
}
const spec = () => ({ enabled: true, width: 17, height: 9, features: { reflections: true, glossy: false } });

test('RHI fog hooks follow actual submission, failed submission and explicit abort',()=>{
  for(const outcome of ['submit','failure','abort']){
    const f=fixture();f.begin();const encoder=f.context.encoder;
    f.context.localFogPass={afterSubmit(actual){assert.equal(actual,encoder);f.events.push('fog:submitted');return Promise.resolve();},
      discard(actual){assert.equal(actual,encoder);f.events.push('fog:discarded');}};
    if(outcome==='abort')f.api.abortFrame();
    else if(outcome==='failure'){f.failSubmit();assert.throws(()=>f.api.submit(),/submit failed/);}
    else f.api.submit();
    assert.equal(f.events.includes('fog:submitted'),outcome==='submit');
    assert.equal(f.events.includes('fog:discarded'),outcome!=='submit');
    if(outcome==='submit')assert.ok(f.events.indexOf('submit')<f.events.indexOf('fog:submitted'));
  }
});

test('ordinary Off is lazy; optical resources prepare only outside a frame and retain immutable capabilities', async () => {
  const f = fixture(); assert.equal(await f.api.prepareOpticalView(), false); assert.deepEqual(f.events, []);
  const options = spec(); assert.equal(await f.api.prepareOpticalView(options), true); options.features.glossy = true;
  assert.equal(f.api.getOpticalViewStatus().ready, true); assert.equal(f.api.getOpticalViewStatus().spec.features.glossy, false);
  assert.equal(f.views.length, 1); assert.equal(await f.api.prepareOpticalView(spec()), true); assert.equal(f.views.length, 1);
  f.begin(); assert.throws(() => f.api.prepareOpticalView(spec()), /outside/);
});

test('explicit capacity forwards a copied snapshot and both request/status mutations cannot change readiness', async () => {
  const f = fixture(), capacity = [128, 128];
  const preparation = f.api.prepareOpticalView({ ...spec(), capacity }); capacity[0] = 1;
  await preparation; assert.deepEqual([...f.views[0].spec.capacity], [128, 128]);
  const status = f.api.getOpticalViewStatus(); status.spec.capacity[0] = 2;
  assert.deepEqual([...f.api.getOpticalViewStatus().spec.capacity], [128, 128]);
  await f.api.prepareOpticalView({ ...spec(), capacity: [128, 128] }); assert.equal(f.views.length, 1);
  await f.api.prepareOpticalView({ ...spec(), capacity: [64, 128] }); assert.equal(f.views.length, 2);
  assert.ok(f.events.includes('dispose:view')); assert.deepEqual([...f.views[1].spec.capacity], [64, 128]);
});

test('omitted capacity remains 64 and is equivalent to explicit default in the readiness key', async () => {
  const f = fixture(); await f.api.prepareOpticalView(spec());
  assert.deepEqual([...f.views[0].spec.capacity], [64, 64]);
  await f.api.prepareOpticalView({ ...spec(), capacity: [64, 64] }); assert.equal(f.views.length, 1);
  await f.api.prepareOpticalView({ ...spec(), capacity: [128, 128] }); assert.equal(f.views.length, 2);
});

test('malformed capacity rejects synchronously before character preparation or resource factory calls', () => {
  for (const capacity of [null, false, 64, [], [64], [64, 64, 64], [64, ,], new Uint32Array([64, 64]),
    [0, 64], [129, 64], [64, 1.5], [NaN, 64], [64, Infinity], ['64', 64], [true, 64]]) {
    const f = fixture(); assert.throws(() => f.api.prepareOpticalView({ ...spec(), capacity }), /capacity/);
    assert.deepEqual(f.events, []); assert.equal(f.views.length, 0);
  }
});

test('budget admission receives actual 128 capacity and rejects before resource allocation, with no fallback', async () => {
  const f = fixture(), create = f.context.proPipelines.createOpticalViewResources;
  let allocations = 0, requestedCapacity;
  f.context.proPipelines.createOpticalViewResources = options => {
    requestedCapacity = [...options.capacity];
    planOpticalLiveView({ width: options.width, height: options.height, capacity: options.capacity,
      features: options.features, maxBytes: options.maxBytes });
    allocations++; return create(options);
  };
  await assert.rejects(f.api.prepareOpticalView({ ...spec(), width: 512, height: 320, capacity: [128, 128],
    features: { reflections: true, glossy: true }, maxBytes: 32 * 1024 ** 2 }), /budget/);
  assert.deepEqual(requestedCapacity, [128, 128]); assert.equal(allocations, 0); assert.equal(f.views.length, 0);
  assert.equal(f.api.getOpticalViewStatus().ready, false);
});
test('RHI snapshots host inputs, encodes to real frame targets and retires only after queue submission', async () => {
  const f = fixture(); await f.api.prepareOpticalView(spec()); f.begin(); const packet = input();
  f.api.stageOpticalFrame(packet); packet.reactivePlan.frameBytes.fill(255); packet.sequence.seed = 99;
  f.api.dispatch(); assert.equal(f.encodings.length, 1);
  assert.equal(f.encodings[0].encoder, f.context.encoder); assert.equal(f.encodings[0].sceneGroup, f.context.proSceneBindGroups[0]);
  assert.equal(f.encodings[0].sequence.seed, 0); assert.equal(f.encodings[0].reactivePlan.frameBytes[0], 0);
  assert.equal(f.encodings[0].postDof, false); assert.equal(f.encodings[0].postTemporal, false); assert.equal(f.encodings[0].lateRaster, false);
  assert.equal(f.context.frame.frameAlpha, 1); assert.deepEqual(f.events.slice(-2), ['scope:push', 'drawn']);
  f.api.submit(); assert.ok(f.events.indexOf('submit') < f.events.indexOf('retire:view'));
  assert.equal(f.context.opticalViewTicket, null); assert.equal(f.context.opticalValidationOpen, false);
});
test('missing full BVH, late layers, generated/path modes and multiple stages reject before character upload', async () => {
  for (const change of [o => { o.characterCapsuleCount = 1; }, o => { o.characterInRayScene = false; },
    o => { o.rasterCharacterPending = true; }, o => { o.rasterRigidPending = true; },
    o => { o.skipSceneRender = true; }, o => { o.renderSolverMode = 1; }, o => { o.frameGenerationMode = 1; }]) {
    const f = fixture(); await f.api.prepareOpticalView(spec()); f.begin(); change(f.context.frame);
    assert.throws(() => f.api.stageOpticalFrame(input())); assert.ok(!f.events.includes('stage:character'));
  }
  const f = fixture(); await f.api.prepareOpticalView(spec()); f.begin(); f.api.stageOpticalFrame(input());
  assert.throws(() => f.api.stageOpticalFrame(input()));
});
test('view/feature drift rejects without optical dispatch, submit failure discards and closes validation scope', async () => {
  const f = fixture(); await f.api.prepareOpticalView(spec()); f.begin(); f.api.stageOpticalFrame(input());
  f.context.viewWidth = 18; assert.throws(() => f.api.dispatch(), /admission changed/); assert.equal(f.encodings.length, 0);
  f.context.viewWidth = 17; f.api.dispatch(); f.failSubmit(); assert.throws(() => f.api.submit(), /submit failed/);
  assert.ok(f.events.includes('discard:view')); assert.ok(f.events.includes('discard:character'));
  assert.equal(f.context.opticalValidationOpen, false); assert.ok(!f.events.includes('retire:view'));
});
test('an owner invalidated by device loss cannot interrupt abort cleanup or scope retirement', async () => {
  const f = fixture(); await f.api.prepareOpticalView(spec()); f.begin(); f.api.stageOpticalFrame(input()); f.api.dispatch();
  f.context.opticalViewTicket.discard = () => { throw Error('already closed'); }; f.lose();
  f.api.abortOpticalView(); assert.equal(f.context.opticalValidationOpen, false); assert.equal(f.context.opticalFrameInput, null);
});
test('failed character input readiness cannot advertise or stage a ready optical view', async () => {
  const f = fixture(); await f.api.prepareOpticalView(spec());
  f.context.opticalCharacterInputs.getStatus = () => ({ ready: false, failed: true });
  assert.equal(f.api.getOpticalViewStatus().ready, false); f.begin();
  assert.throws(() => f.api.stageOpticalFrame(input())); assert.ok(!f.events.includes('stage:character'));
});
test('optical staging cannot precede successful current-frame scene/refit publication', async () => {
  const f = fixture(); await f.api.prepareOpticalView(spec()); f.begin(); f.context.opticalScenePublished = false;
  assert.throws(() => f.api.stageOpticalFrame(input())); assert.ok(!f.events.includes('stage:character'));
});
test('character preparation rejection is handled immediately while previous view retirement remains pending', async () => {
  const f = fixture(); await f.api.prepareOpticalView(spec()); let finish;
  f.views[0].dispose = () => new Promise(resolve => { finish = resolve; });
  f.api.prepareOpticalCharacterInputs = () => Promise.reject(Error('input fence failed'));
  const pending = f.api.prepareOpticalView({ ...spec(), width: 18 });
  await assert.rejects(pending, /input fence failed/); finish();
  assert.equal(f.api.getOpticalViewStatus().ready, false);
});
test('abort releases an unsubmitted frame but never discards slots after actual queue submission', async () => {
  for (const submitted of [false, true]) {
    const f = fixture(); await f.api.prepareOpticalView(spec()); f.begin(); f.api.stageOpticalFrame(input()); f.api.dispatch();
    f.context.frameSubmitted = submitted;
    assert.equal(f.api.abortFrame(), !submitted); assert.equal(f.context.encoder, null); assert.equal(f.context.frame, null);
    assert.equal(f.events.includes('discard:view'), !submitted);
    assert.equal(f.events.includes('discard:character'), !submitted);
    if (submitted) assert.equal(f.context.opticalViewSpec, null);
  }
});
test('optical post consumes raw resolved HDR for metering and never repeats DOF or path denoising', () => {
  const meterStart = source.indexOf('        exposureMeter?.encode(encoder, opticalViewTicket?.output.createView()');
  const meter = source.slice(meterStart, source.indexOf('        const tw =', meterStart));
  const postStart = source.indexOf('        postUniformData[8] =');
  const post = source.slice(postStart, source.indexOf('        const cam =', postStart));
  assert.ok(meterStart > 0 && postStart > 0);
  for (const optical of [false, true]) {
    const raw = {}, ordinary = {}, measured = [], data = new Float32Array(52);
    vm.runInNewContext(meter + post, { opticalViewTicket: optical ? { output: { createView: () => raw } } : null,
      frame: { autoExposure: true, frameAlpha: 1, dofMode: 3, pathDenoise: .8, motionBlurAmount: .4 },
      proPipelines: { isCoreReady: () => false }, targets: { state: { fxColorView: ordinary } }, encoder: {},
      exposureMeter: { encode(...args) { measured.push(args); } }, postUniformData: data, layeredDof: false });
    assert.equal(measured[0][1], optical ? raw : ordinary); assert.equal(measured[0][2], optical);
    assert.equal(data[8], 1); assert.equal(data[10], optical ? 0 : 3);
    assert.ok(Math.abs(data[13] - (optical ? 0 : .8)) < 1e-6); assert.ok(Math.abs(data[12] - .4) < 1e-6);
  }
});
