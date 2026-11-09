import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const ownerStart = source.indexOf("backend: 'webgpu'");
const relativeBegin = source.slice(ownerStart).search(/^      dispose\(\) \{/m);
assert.ok(relativeBegin > 0, 'select outer renderer owner, not a nested transaction');
const begin = ownerStart + relativeBegin;
const end = source.indexOf('      /**', begin);

for (const firstJob of ['glossy', 'indirect']) {
test(`actual RHI cleanup drains both optional jobs (${firstJob} settles first) including rejection and disposes once`, async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  let finishUpscale;
  const upscalePending = new Promise(resolve => { finishUpscale = resolve; });
  let finishCompiler, finishGpu;
  const compilerPending = new Promise(resolve => { finishCompiler = resolve; });
  const gpuPending = new Promise(resolve => { finishGpu = resolve; });
  let finishUpload,aborts=0,characterAborts=0,characterDisposals=0;
  const uploadPending=new Promise(resolve=>{finishUpload=resolve;});
  let finishAerial;
  const aerialPending=new Promise(resolve=>{finishAerial=resolve;});
  let finishTechnique,techniqueCloses=0;
  const techniquePending=new Promise(resolve=>{finishTechnique=resolve;});
  const finishes = {};
  const optionalJobs = Object.fromEntries(['glossy', 'indirect'].map(name => [name, {
    promise: new Promise((resolve, reject) => { finishes[name] = name === firstJob ? resolve : reject; }),
    failure: null,
  }]));
  const events = [];
  const resource = name => ({ destroy: () => events.push(name), dispose: () => events.push(name) });
  const context = {
    frameSubmitted: false,
    opticalCharacterInputs: null, abortOpticalCharacterInputs() {}, opticalView: null, opticalViewJob: null, abortOpticalView() {},
    primaryReadback: null, adaptiveAerialOwner: null,
    indirectTechniqueOwner: {close(){techniqueCloses++;return techniquePending;}}, dofOwner: null, dofHistory: null,
    lazyPrimaryTransmission:false,transmissionObserver:null,transmissionObserverJob:null,
    abortTransmissionSample() { assert.equal(context.lazyPrimaryTransmission,false); assert.equal(context.transmissionObserver,null); },
    lease: null,
    characterPass:{abort(){characterAborts++;},dispose(){characterDisposals++;}},
    reflectionCompilePromise: pending,
    optionalJobs,
    outputDofPromise: Promise.reject(new Error('test compile failure')),
    gpuTimer: resource('timer'), uniformBuffers: [resource('uniform')],
    exposureMeter: resource('meter'),
    postUniformBuffers: [resource('post')], blitUniformBuffer: resource('blit'),
    sceneBuffers: resource('scene'), sceneTextures: resource('textures'),
    targets: {...resource('targets'),closeAerialComparison:()=>aerialPending}, device: {...resource('device'),queue:{onSubmittedWorkDone:()=>{events.push('gpu:wait');return gpuPending;}}},
    rigidPass:resource('rigid'),rocketPlumePass:resource('plume'),localFogPass:null,
    staticSunPass:null,staticSunPreparation:null,staticSunSnapshot:null,sunLensOwner:null,grassPass:null,grassCover:null,grassPreparation:null,
    rigidTextures:new Set([resource('rigid-atlas')]),rigidPreparation:null,rocketPlumePreparation:null,localFogPreparation:null,
    rigidUploads:new Set([uploadPending]),rigidLifetime:{abort(){aborts++;}},
    proPipelines: {
      stopCompilation: () => { events.push('stop'); return compilerPending; },
      disposeSkyFrame: () => events.push('sky'),
    },
    postPipelines: { stopUpscaleCompilation: () => upscalePending },
    context: { unconfigure: () => events.push('unconfigure') },
    refitPass: null, frameAdmission: null, emptyStatus: null, refitStatusMonitor: null,
  };
  vm.runInNewContext(`let disposed = false, disposePromise = null, refitPending = false, refitPublication = null, encoder = null; this.rhi = ({${source.slice(begin, end)}}); this.isDisposed = () => disposed;`, context);
  const first = context.rhi.dispose();
  assert.equal(characterAborts,1);assert.equal(characterDisposals,1);
  assert.equal(context.rhi.dispose(), first);
  assert.equal(context.isDisposed(), true);
  await Promise.resolve();
  assert.deepEqual(events, ['stop']);
  finish();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(events, ['stop'], 'optional admitted work must also drain before resource destruction');
  finishes[firstJob]();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(events, ['stop'], 'the other optional job still owns the device');
  finishes[firstJob === 'glossy' ? 'indirect' : 'glossy'](new Error('optional compile failure'));
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(events, ['stop'], 'upscale compiler must retire before device destruction');
  finishUpscale();
  await Promise.resolve();await Promise.resolve();
  assert.deepEqual(events,['stop'],'texture upload still owns atlas/device after compiler retirement');
  finishUpload();
  await tick();
  assert.deepEqual(events,['stop'],'paired HDR maps must retire before borrowed resources');
  finishAerial();
  await tick();
  assert.deepEqual(events, ['stop'], 'sky resources remain live while the compiler still owns the device');
  finishCompiler();
  await tick();
  assert.deepEqual(events,['stop'],'indirect technique preparation must drain before GPU/resource retirement');
  assert.equal(techniqueCloses,1);
  finishTechnique();
  await tick();
  assert.deepEqual(events, ['stop', 'gpu:wait'], 'sky resources remain live until submitted GPU work completes');
  finishGpu();
  await first;
  assert.equal(aborts,1,'owned fetch lifetime aborts once');
  const sky = source.includes('proPipelines.disposeSkyFrame();') ? ['sky'] : [];
  assert.deepEqual(events, ['stop', 'gpu:wait', ...sky, 'meter', 'rigid','plume','rigid-atlas','timer', 'uniform', 'post', 'blit', 'scene', 'textures', 'targets', 'unconfigure', 'device']);
  await context.rhi.dispose();
  assert.equal(events.filter(name => name === 'device').length, 1);
  assert.equal(events.filter(name => name === 'sky').length, sky.length);
});
}

test('actual disposal aborts observation and drains mapping plus pending preparation before borrowed resources', async () => {
  let finishMap, finishPreparation;
  const maps = new Promise(resolve => finishMap = resolve), preparation = new Promise(resolve => finishPreparation = resolve);
  const events = [], sampled = {};
  const resource = name => ({ dispose() { events.push(name); }, destroy() { events.push(name); } });
  const context = {
    frameSubmitted: false,
    opticalCharacterInputs: null, abortOpticalCharacterInputs() {}, opticalView: null, opticalViewJob: null, abortOpticalView() {},
    lazyPrimaryTransmission:true,transmissionSampleEncoder:sampled,transmissionObserverJob:preparation,
    transmissionObserver: { abort(encoder) { assert.equal(encoder, sampled); events.push('observer:abort'); return maps; },
      close() { events.push('observer:close'); return maps; } },
    primaryReadback:null,adaptiveAerialOwner:null,indirectTechniqueOwner:null,dofOwner:null,dofHistory:null,lease:null,characterPass:null,reflectionCompilePromise:null,optionalJobs:{},outputDofPromise:null,
    proPipelines:{stopCompilation(){events.push('compiler:stop');return Promise.resolve();},disposeSkyFrame(){}},
    postPipelines:{stopUpscaleCompilation(){}},rigidLifetime:{abort(){}},rigidUploads:[],
    rigidPreparation:null,rocketPlumePreparation:null,localFogPreparation:null,rigidPass:null,rocketPlumePass:null,localFogPass:null,rigidTextures:new Set(),
    staticSunPass:null,staticSunPreparation:null,staticSunSnapshot:null,sunLensOwner:null,grassPass:null,grassCover:null,grassPreparation:null,
    exposureMeter:null,refitPass:null,refitStatusMonitor:null,frameAdmission:null,gpuTimer:null,
    uniformBuffers:[],postUniformBuffers:[],blitUniformBuffer:resource('blit'),sceneBuffers:resource('scene'),
    sceneTextures:resource('textures'),targets:resource('targets'),emptyStatus:null,
    device:{queue:{async onSubmittedWorkDone(){events.push('gpu:drain');}},destroy(){events.push('device');}},
    context:{unconfigure(){events.push('unconfigure');}},
  };
  const a = source.indexOf('    function abortTransmissionSample()'), b = source.indexOf('    if (lazyPrimaryTransmission)', a);
  vm.runInNewContext(`let disposed=false,disposePromise=null,refitPending=false,encoder=null;
    ${source.slice(a,b)}this.rhi=({${source.slice(begin,end)}});`, context);
  const draining = context.rhi.dispose(); assert.equal(context.rhi.dispose(), draining);
  assert.equal(context.transmissionSampleEncoder, null);
  await tick(); assert.deepEqual(events, ['observer:abort','observer:close','compiler:stop']);
  finishMap(); await tick(); assert.deepEqual(events, ['observer:abort','observer:close','compiler:stop']);
  finishPreparation(); await draining;
  assert.deepEqual(events, ['observer:abort','observer:close','compiler:stop','gpu:drain','blit','scene','textures','targets','unconfigure','device']);
  await context.rhi.dispose(); assert.equal(events.filter(e => e === 'device').length, 1);
});

test('startup reflection compilation is tracked by the same promise used for teardown', () => {
  assert.ok(source.includes('ensureReflectionPasses().catch(reportReflectionFailure)'));
  assert.doesNotMatch(source, /^    proPipelines\.compileReflectionPasses\(\)\.catch/m);
  assert.doesNotMatch(source,/ensureStandardPipeline|standardPipelinePromise/);
  for (const name of ['ensureReflectionPasses', 'ensureOutputDofPipeline']) {
    assert.match(source, new RegExp(`function ${name}\\([^\\n]*\\) \\{\\s*if \\(disposed\\)`));
  }
});

test('actual RHI resource cleanup failure still unconfigures and discards its lease', async () => {
  const events = [];
  const resource = { dispose() {}, destroy() {} };
  const context = {
    frameSubmitted: false,
    opticalCharacterInputs: null, abortOpticalCharacterInputs() {}, opticalView: null, opticalViewJob: null, abortOpticalView() {},
    primaryReadback: null, adaptiveAerialOwner: null, indirectTechniqueOwner: null, dofOwner: null, dofHistory: null,
    lazyPrimaryTransmission:false,transmissionObserver:null,transmissionObserverJob:null,
    abortTransmissionSample() { assert.equal(context.lazyPrimaryTransmission,false); assert.equal(context.transmissionObserver,null); },
    lease: { onDeviceLost(value) { assert.equal(value, null); }, async release({ discard }) {
      events.push(['release', discard]); } },
    characterPass: null, reflectionCompilePromise: null, optionalJobs: {}, outputDofPromise: null,
    proPipelines: { stopCompilation() {}, disposeSkyFrame() {} },
    postPipelines: { stopUpscaleCompilation() {} },
    rigidLifetime: { abort() {} }, rigidUploads: [], rigidPreparation: null, rocketPlumePreparation: null, localFogPreparation: null,
    rigidPass: null, rocketPlumePass: null, localFogPass: null, rigidTextures: new Set(),
    staticSunPass:null,staticSunPreparation:null,staticSunSnapshot:null,sunLensOwner:null,grassPass:null,grassCover:null,grassPreparation:null,
    device: { queue: { async onSubmittedWorkDone() {} }, destroy() { assert.fail('shared device directly destroyed'); } },
    exposureMeter: null, refitPass: null, refitStatusMonitor: null, frameAdmission: null, gpuTimer: null,
    uniformBuffers: [], postUniformBuffers: [], blitUniformBuffer: resource, sceneBuffers: resource,
    sceneTextures: resource, emptyStatus: null,
    targets: { dispose() { throw Error('target cleanup failed'); } },
    context: { unconfigure() { events.push(['unconfigure']); } },
  };
  vm.runInNewContext(`let disposed=false, disposePromise=null, refitPending=false, encoder=null;
    this.rhi=({${source.slice(begin,end)}});`, context);
  await assert.rejects(context.rhi.dispose(), /target cleanup failed/);
  assert.deepEqual(events, [['unconfigure'], ['release', true]]);
});
