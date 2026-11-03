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
  const seedClosures = [];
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
    primarySeedResource: null,
    primarySeedComparison: null,
    finishPrimarySeedFrame() { seedClosures.push('finish'); },
    primaryReadback: null, adaptiveAerialOwner: null,
    lazyPrimaryTransmission:false,transmissionObserver:null,transmissionObserverJob:null,
    abortTransmissionSample() { assert.equal(context.lazyPrimaryTransmission,false); assert.equal(context.transmissionObserver,null); },
    lease: null,
    characterPass:null,
    exposureMeter:null,
    refitPass: owner('refit'), frameAdmission: owner('admission'), refitStatusMonitor: owner('monitor'),
    uniformBuffers: [resource('uniform')], postUniformBuffers: [resource('post')],
    blitUniformBuffer: resource('blit'), sceneBuffers: resource('scene'),
    sceneTextures: resource('textures'), targets: resource('targets'),
    emptyStatus: resource('status'), device: {...resource('device'),queue:{onSubmittedWorkDone:async()=>{retirement.push('gpu');}}}, gpuTimer: null,
    rigidPass:null,rocketPlumePass:null,rigidPreparation:null,rocketPlumePreparation:null,rigidTextures:new Set(),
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
  return { events, retirement, seedClosures, hasSkyFrame: source.includes('proPipelines.disposeSkyFrame();'),
    rhi: context.rhi, state: context.state, recover() { fail = false; } };
}

for (const failed of ['refit', 'monitor', 'admission']) {
  test(`RHI retains borrowed resources when ${failed} retirement fails and permits retry`, async () => {
    const f = fixture(failed);
    const first = f.rhi.dispose();
    assert.equal(f.rhi.dispose(), first);
    await assert.rejects(first, /fence refused/);
    assert.equal(f.state().disposed, true);
    assert.equal(f.state().encoder, null);
    assert.equal(f.state().refitPending, false);
    assert.equal(f.state().refitPublication, null);
    assert.deepEqual(f.seedClosures, ['finish']);
    assert.deepEqual(f.events.filter(e => typeof e === 'string'),
      failed === 'refit' ? ['refit'] : failed === 'monitor' ? ['refit', 'monitor'] : ['refit', 'monitor', 'admission']);
    assert.deepEqual(f.events.filter(Array.isArray), [['abort', 'refit', 'pending'], ['abort', 'monitor', 'pending']]);
    f.recover();
    const retry = f.rhi.dispose();
    assert.notEqual(retry, first);
    await retry;
    assert.equal(f.rhi.dispose(), retry);
    assert.deepEqual(f.seedClosures, ['finish', 'finish']);
    for (const name of ['uniform', 'post', 'blit', 'scene', 'textures', 'targets', 'status', 'device']) {
      assert.equal(f.events.filter(e => e === name).length, 1, name);
    }
    assert.ok(f.events.lastIndexOf('admission') < f.events.indexOf('scene'));
    const sky = f.hasSkyFrame ? ['sky'] : [];
    assert.deepEqual(f.retirement, ['compiler', 'gpu', ...sky, 'compiler', 'gpu', ...sky]);
  });
}
