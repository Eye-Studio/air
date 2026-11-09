import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {createAdaptiveAerial} from '../rhi/adaptive-aerial.mjs';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const start = source.indexOf('    let refitEnabled = wantCharacterGpuRefit;');
const end = source.indexOf('    function mutableRigidResources()', start);
assert.ok(start > 0 && end > start);

async function prepare({ fail, abort = false, cleanupFails = false, requested = true } = {}) {
  const events = [], lifetime = new AbortController();
  let statusFailure;
  const owner = name => ({ dispose: async () => {
    events.push(`dispose:${name}`);
    if (cleanupFails) throw Error('cleanup failed');
  } });
  const context = {
    wantCharacterGpuRefit: requested, refitPass: null, frameAdmission: null, emptyStatus: null, refitStatusMonitor: null,
    disposed: false, onCharacterShadowFallback: () => events.push('notify:cpu'),
    checkOpen: () => lifetime.signal.throwIfAborted(),
    onStage: async (_label, work) => { const result = await work(); lifetime.signal.throwIfAborted(); return result; },
    device: { createBuffer: () => ({ destroy: () => events.push('destroy:status') }) },
    GPUBufferUsage: { STORAGE: 128 },
    console: { warn: () => events.push('warning') },
    window: {
      EngineCharacterShadowRefitShaders: { source: 'shader' },
      EngineCharacterShadowGpu: {
        createRefitPass: async () => {
          events.push('create:refit');
          if (fail === 'refit') throw Error('refit rejected');
          return owner('refit');
        },
        createAdmissionPass: async () => {
          events.push('create:admission');
          if (abort) lifetime.abort();
          if (fail === 'admission') throw Error('admission rejected');
          return owner('admission');
        },
        createStatusMonitor: (_device, options) => { statusFailure = options.onFailure; return owner('monitor'); },
      },
    },
  };
  if (fail === 'modules') delete context.window.EngineCharacterShadowGpu;
  const result = await vm.runInNewContext(`(async () => { ${source.slice(start, end)}
    return { enabled: refitEnabled, failure: refitFailure, refitPass, frameAdmission, emptyStatus,
      disable: () => { refitEnabled = false; },
      state: () => ({ enabled: refitEnabled, failure: refitFailure }) };
  })()`, context);
  return { result, events, context, rejectStatus: error => statusFailure(error) };
}

test('optional GPU startup rejection retains full-mesh CPU mode and retires partial owners', async () => {
  for (const fail of ['refit', 'admission', 'modules']) {
    const { result, events } = await prepare({ fail });
    assert.equal(result.enabled, false);
    assert.ok(result.failure);
    assert.equal(result.refitPass, null);
    assert.equal(result.frameAdmission, null);
    assert.equal(result.emptyStatus, null);
    assert.equal(events.filter(e => e === 'warning').length, 1);
    assert.equal(events.includes('dispose:refit'), fail === 'admission');
  }
});

test('GPU startup success and CPU default preserve their resource selection', async () => {
  const gpu = await prepare();
  assert.equal(gpu.result.enabled, true);
  assert.equal(gpu.result.failure, null);
  assert.ok(gpu.result.refitPass && gpu.result.frameAdmission && gpu.result.emptyStatus);
  assert.equal(gpu.events.includes('warning'), false);
  const cpu = await prepare({ requested: false });
  assert.equal(cpu.result.enabled, false);
  assert.equal(cpu.result.failure, null);
  assert.deepEqual(cpu.events, []);
});

test('GPU status rejection latches exact CPU mode once and ignores late disposal callbacks', async () => {
  const live = await prepare();
  live.rejectStatus(Error('GPU status rejected: 1'));
  live.rejectStatus(Error('duplicate'));
  assert.equal(live.result.state().enabled, false);
  assert.equal(live.result.state().failure, 'GPU status rejected: 1');
  assert.equal(live.events.filter(e => e === 'notify:cpu').length, 1);
  const paused = await prepare();
  paused.result.disable();
  paused.rejectStatus(Error('pending GPU status rejected while CPU selected'));
  assert.match(paused.result.state().failure, /while CPU selected/);
  assert.equal(paused.events.filter(e => e === 'notify:cpu').length, 1);
  const closed = await prepare();
  closed.context.disposed = true;
  closed.rejectStatus(Error('late map failure'));
  assert.equal(closed.result.state().failure, null);
  assert.equal(closed.events.includes('notify:cpu'), false);
});

test('cancellation and failed resource retirement cannot become successful CPU construction', async () => {
  await assert.rejects(prepare({ abort: true }), { name: 'AbortError' });
  await assert.rejects(prepare({ fail: 'admission', cleanupFails: true }), /cleanup failed/);
});

function frameHost(partial, { lazyTransmission = false } = {}) {
  const events = [];
  const methods = source.slice(source.indexOf('      setScene(scene) {'), source.indexOf('      drawView(view) {'));
  const capabilities = source.slice(source.indexOf('      get characterGpuRefit()'), source.indexOf('      ensureReflectionPasses,'));
  const context = {
    disposed: false, encoder: null, frame: null, primaryHitDiagnostics: false, dofOwner: null,
    indirectTechniqueOwner: null, indirectTechniqueRadius: null, indirectExtentGate: null,
    stochasticSampleTick: 0, nextStochasticSampleTick: tick => tick < 0xffffff ? tick + 1 : 1,
    dofHistory: { beginFrame() {}, frameOpen: false }, dofMotionCut: false, dofOpticalFrameCut: false,
    adaptiveAerialOwner:createAdaptiveAerial({prepare(){assert.fail('unrequested aerial prepare');},publish(){assert.fail('unrequested aerial publication');}}),refitPass: {
      encode() { events.push(partial ? 'encode:partial' : 'encode:preflight'); throw Error('refit rejected'); },
      abort() { events.push('abort'); if (!partial) throw Error('not in flight'); },
      invalidateOutput() { throw Error('closed owner must not be invalidated'); },
    },
    lazyPrimaryTransmission:lazyTransmission,transmissionObserver:null,transmissionObserverJob:null,transmissionSampleEncoder:null,
    needsTransmissionObservation:()=>false,
    abortOpticalCharacterInputs() {},
    opticalFrameInput: null, opticalViewTicket: null, opticalScenePublished: false, frameSubmitted: false, abortOpticalView() {},
    abortTransmissionSample() { assert.equal(context.lazyPrimaryTransmission,false); assert.equal(context.transmissionObserver,null); },
    refitEnabled: true, refitFailure: null, refitPending: false, refitPublication: null, refitStatusMonitor: null,
    sceneBuffers: {
      getCharacterShadowRefitOutput: () => ({ outputBuffer: {}, outputBytes: 64 }),
      setScene: (_frame, scene) => events.push(scene.characterShadowBvh ? 'upload:cpu-full-mesh' : 'upload:other'),
    },
    gpuTimer: { wrapEncoder: raw => raw, beginEncoder: () => events.push('timer:begin'), cancelActive: () => events.push('timer:cancel') },
    primaryWater: true, primaryTransmission: true, worldGeometry: true, orbitalGeometry: true, lineLighting: true, cloudTransport: true, lazyCloudTransport: false,
    device: { createCommandEncoder: () => ({}) },
    proPipelines: { publishCore: () => false, isCoreReady: () => true, publishTransmission: () => false },
    targets: { beginFrame: () => events.push('targets:begin') },
    characterPass: null, rigidPass: null, rocketPlumePass: null, localFogPass: null, overlayViews: [],
    staticSunPass:null,staticSunPreparation:null,staticSunSnapshot:null,grassPass:null,grassCover:null,
  };
  if (lazyTransmission) {
    context.transmissionObserver = {
      beginSample(encoder, count) { assert.equal(count, 1); events.push(['sample:begin', encoder]); },
      abort(encoder) { events.push(['sample:abort', encoder]); return Promise.resolve(); },
    };
    context.needsTransmissionObservation = () => true;
    const a = source.indexOf('    function abortTransmissionSample()');
    const b = source.indexOf('    if (lazyPrimaryTransmission)', a);
    vm.runInNewContext(source.slice(a, b), context);
  }
  vm.runInNewContext(`api = { ${capabilities} ${methods} };`, context);
  return { context, events, api: context.api };
}

test('preflight and partial encode failure discard the encoder and permit a full CPU next frame', () => {
  for (const partial of [false, true]) {
    const { context, api, events } = frameHost(partial);
    api.beginFrame({});
    assert.throws(() => api.setScene({ characterShadowGpu: { plan: {} } }), error => {
      assert.equal(error.code, 'AIR_CHARACTER_REFIT_RETRY_CPU');
      assert.equal(error.cause.message, 'refit rejected');
      return true;
    });
    assert.equal(context.encoder, null);
    assert.equal(context.frame, null);
    assert.equal(context.refitPending, false);
    assert.equal(context.refitPublication, null);
    assert.equal(api.characterGpuRefit, false);
    assert.equal(api.characterGpuRefitFailure, 'refit rejected');
    assert.equal(events.filter(e => e === 'timer:cancel').length, 1);
    assert.throws(() => api.setCharacterGpuRefitEnabled(true), /idle prepared RHI/);
    api.beginFrame({});
    api.setScene({ characterShadowBvh: { authoredTriangles: true } });
    assert.ok(context.encoder);
    assert.equal(events.at(-1), 'upload:cpu-full-mesh');
  }
});

test('lazy observation is aborted with the discarded refit encoder, not left for a later submission', () => {
  for (const partial of [false, true]) {
    const { context, api, events } = frameHost(partial, { lazyTransmission: true });
    api.beginFrame({ primaryViewCount: 1 });
    const sampled = context.encoder;
    assert.equal(context.transmissionSampleEncoder, sampled);
    assert.throws(() => api.setScene({ characterShadowGpu: { plan: {} } }), /retry next frame/);
    assert.equal(context.transmissionSampleEncoder, null); assert.equal(context.encoder, null);
    const aborted = events.filter(e => Array.isArray(e) && e[0] === 'sample:abort');
    assert.equal(aborted.length, 1); assert.equal(aborted[0][1], sampled);
    assert.equal(api.characterGpuRefit, false);
  }
});

test('host recovery discards rigid packet and does not commit motion or swallow unrelated errors', () => {
  const begin = app.indexOf('  let presentTiming;');
  const finish = app.indexOf('  if (!skipSceneRender && (characterDraw', begin);
  assert.ok(begin > 0 && finish > begin);
  for (const code of ['AIR_CHARACTER_REFIT_RETRY_CPU', 'UNRELATED']) {
    const events = [], context = {
      framePacket: { render: { rigidDraw: { discard: () => events.push('discard'), commit: () => events.push('commit') } } },
      window: { EnginePresenter: { presentFrame: () => { const error = Error('failed'); error.code = code; throw error; } } },
      rhi: {}, graphicsCompare: null, enableStereo: false, renderWidth: 1, renderHeight: 1, framePerf: null,
      forceResetAccumulation: false, updateCharacterShadowBackendStatus: () => events.push('status'),
      characterLayer: { discardOpticalGeometrySnapshot: () => events.push('optical-discard') }, opticalGame: null,
      console: { warn: () => events.push('warning') },
    };
    const run = () => vm.runInNewContext(`(function () { ${app.slice(begin, finish)} return 'committed'; })()`, context);
    if (code === 'UNRELATED') assert.throws(run, /failed/);
    else {
      assert.equal(run(), undefined);
      assert.equal(context.forceResetAccumulation, true);
      assert.deepEqual(events, ['discard', 'optical-discard', 'status', 'warning']);
    }
    assert.equal(events.includes('commit'), false);
    assert.equal(events.filter(e => e === 'optical-discard').length, 1);
  }
});
