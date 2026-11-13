import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function fixture(failingOwner) {
  const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const start = source.indexOf('      dispose() {', source.indexOf('setCharacterGpuRefitEnabled'));
  const end = source.indexOf('      /**', start);
  assert.ok(start >= 0 && end > start);
  const events = [];
  const retirement = [];
  let fail = true;
  const owner = name => ({
    async dispose() {
      events.push(name);
      if (name === failingOwner && fail) throw new Error('fence refused');
    },
    abort(encoder) { events.push(['abort', name, encoder]); },
  });
  const resource = name => ({ destroy() { events.push(name); }, dispose() { events.push(name); } });
  const context = {
    frameSubmitted: false,
    opticalView: failingOwner === 'view' ? owner('view') : null, opticalViewJob: null, abortOpticalView() {},
    opticalCharacterInputs: failingOwner === 'optical' ? owner('optical') : null, abortOpticalCharacterInputs() {},
    primaryReadback: null, adaptiveAerialOwner: null, indirectTechniqueOwner: null, dofOwner: null, dofHistory: null,
    lazyPrimaryTransmission:false,transmissionObserver:null,transmissionObserverJob:null,
    abortTransmissionSample() { assert.equal(context.lazyPrimaryTransmission,false); assert.equal(context.transmissionObserver,null); },
    lease: null,
    characterPass:null,sunLensOwner:null,grassPass:null,grassCover:null,grassPreparation:null,
    exposureMeter:null,
    refitPass: owner('refit'), frameAdmission: owner('admission'), refitStatusMonitor: owner('monitor'),
    uniformBuffers: [resource('uniform')], postUniformBuffers: [resource('post')],
    blitUniformBuffer: resource('blit'), sceneBuffers: resource('scene'),
    sceneTextures: resource('textures'), targets: resource('targets'),
    emptyStatus: resource('status'), device: {...resource('device'),queue:{onSubmittedWorkDone:async()=>{retirement.push('gpu');}}}, gpuTimer: null,
    rigidPass:null,primaryMeshPass:null,primaryMeshPreparation:null,primaryPlanetMeshPass:null,primaryPlanetMeshPreparation:null,rocketPlumePass:null,localFogPass:null,rigidPreparation:null,rocketPlumePreparation:null,localFogPreparation:null,rigidTextures:new Set(),
    staticSunPass:null,staticSunPreparation:null,staticSunSnapshot:null,
    rigidUploads:new Set(),rigidLifetime:{abort(){}},
    context: { unconfigure() {} },
    proPipelines: {
      stopCompilation: async () => { retirement.push('compiler'); },
      disposeSkyFrame: () => { retirement.push('sky'); },
    },
    postPipelines: { stopUpscaleCompilation: () => Promise.resolve() },
    reflectionCompilePromise: null, outputDofPromise: null,
    optionalJobs: { glossy: { promise: null, failure: null }, indirect: { promise: null, failure: null } },
  };
  vm.createContext(context);
  vm.runInContext(`let disposePromise = null, disposed = false, refitPending = true;
    let encoder = 'pending', refitPublication = {};
    globalThis.rhi = ({${source.slice(start, end)}});
    globalThis.state = () => ({disposed, encoder, refitPending, refitPublication});`, context);
  return { events, retirement, hasSkyFrame: source.includes('proPipelines.disposeSkyFrame();'),
    rhi: context.rhi, state: context.state, context, recover() { fail = false; } };
}

test('primary material preparation drains before the GPU fence and owned buffer retirement', async () => {
  const f = fixture(null); let release, retired = 0;
  f.context.primaryMeshPreparation = new Promise(resolve => { release = resolve; });
  f.context.primaryMeshPass = { dispose() {
    assert.ok(f.retirement.includes('gpu'), 'Borrowed resources must be fenced before mesh destruction');
    retired++;
  } };
  const pending = f.rhi.dispose();
  await Promise.resolve(); assert.equal(retired, 0); assert.equal(f.retirement.includes('gpu'), false);
  release(); await pending; assert.equal(retired, 1);
});

test('failed GPU fence retains both primary owners, scene resources and lease until successful retry', async () => {
  const f=fixture(null);let refuse=true,retired=0,released=0,unconfigured=0;
  f.context.device.queue.onSubmittedWorkDone=async()=>{if(refuse)throw Error('queue fence rejected');f.retirement.push('gpu');};
  f.context.primaryMeshPass={dispose(){retired++;}};
  f.context.primaryPlanetMeshPass={dispose(){retired++;}};
  f.context.lease={onDeviceLost(){},async release(){released++;}};
  f.context.context.unconfigure=()=>{unconfigured++;};
  const first=f.rhi.dispose();assert.equal(f.rhi.dispose(),first);
  await assert.rejects(first,/queue fence rejected/);
  assert.equal(retired,0);assert.equal(released,0);assert.equal(unconfigured,0);
  assert.deepEqual(f.events.filter(e=>typeof e==='string'),[]);
  refuse=false;const retry=f.rhi.dispose();assert.notEqual(retry,first);await retry;
  assert.equal(retired,2);assert.equal(released,1);assert.equal(unconfigured,1);
});

for (const failed of ['refit', 'monitor', 'admission', 'optical', 'view']) {
  test(`RHI retains borrowed resources when ${failed} retirement fails and permits retry`, async () => {
    const f = fixture(failed);
    const first = f.rhi.dispose();
    assert.equal(f.rhi.dispose(), first);
    await assert.rejects(first, /fence refused/);
    assert.equal(f.state().disposed, true);
    assert.equal(f.state().encoder, null);
    assert.equal(f.state().refitPending, false);
    assert.equal(f.state().refitPublication, null);
    assert.deepEqual(f.events.filter(e => typeof e === 'string'),
      failed === 'view' ? ['view'] : failed === 'optical' ? ['optical'] : failed === 'refit' ? ['refit'] : failed === 'monitor' ? ['refit', 'monitor'] : ['refit', 'monitor', 'admission']);
    assert.deepEqual(f.events.filter(Array.isArray), [['abort', 'refit', 'pending'], ['abort', 'monitor', 'pending']]);
    f.recover();
    const retry = f.rhi.dispose();
    assert.notEqual(retry, first);
    await retry;
    assert.equal(f.rhi.dispose(), retry);
    for (const name of ['uniform', 'post', 'blit', 'scene', 'textures', 'targets', 'status', 'device']) {
      assert.equal(f.events.filter(e => e === name).length, 1, name);
    }
    assert.ok(f.events.lastIndexOf('admission') < f.events.indexOf('scene'));
    const sky = f.hasSkyFrame ? ['sky'] : [];
    assert.deepEqual(f.retirement, ['compiler', 'gpu', ...sky, 'compiler', 'gpu', ...sky]);
  });
}
