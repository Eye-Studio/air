import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function fixture(failingOwner,{metadata=false}={}) {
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
    primaryReadback: null, adaptiveAerialOwner: null,
    lazyPrimaryTransmission:false,transmissionObserver:null,transmissionObserverJob:null,
    abortTransmissionSample() { assert.equal(context.lazyPrimaryTransmission,false); assert.equal(context.transmissionObserver,null); },
    lease: null,
    characterPass:null,sunLensOwner:null,grassPass:null,grassCover:null,grassPreparation:null,
    exposureMeter:null,
    refitPass: owner('refit'), frameAdmission: owner('admission'), refitStatusMonitor: owner('monitor'),
    uniformBuffers: [resource('uniform')], postUniformBuffers: [resource('post')],
    cameraSolarBuffers:metadata?Array.from({length:3},(_,i)=>({...resource('camera-solar-'+i),size:16})):[],
    blitUniformBuffer: resource('blit'), sceneBuffers: resource('scene'),
    sceneTextures: resource('textures'), targets: resource('targets'),
    emptyStatus: resource('status'), device: {...resource('device'),queue:{onSubmittedWorkDone:async()=>{retirement.push('gpu');}}}, gpuTimer: null,
    rigidPass:null,rocketPlumePass:null,localFogPass:null,rigidPreparation:null,rocketPlumePreparation:null,localFogPreparation:null,rigidTextures:new Set(),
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
  return { events, retirement, cameraSolarBuffers:context.cameraSolarBuffers,hasSkyFrame: source.includes('proPipelines.disposeSkyFrame();'),
    rhi: context.rhi, state: context.state, recover() { fail = false; } };
}

test('camera solar buffers survive failed borrowed-resource retirement and close once on successful retry',async()=>{
  const f=fixture('refit',{metadata:true});assert.equal(f.cameraSolarBuffers.length,3);
  assert.equal(f.cameraSolarBuffers.reduce((sum,b)=>sum+b.size,0),48);
  await assert.rejects(f.rhi.dispose(),/fence refused/);
  assert.ok(!f.events.some(event=>typeof event==='string'&&event.startsWith('camera-solar-')));
  f.recover();await f.rhi.dispose();await f.rhi.dispose();
  for(let i=0;i<3;i++)assert.equal(f.events.filter(event=>event==='camera-solar-'+i).length,1);
  assert.ok(f.events.lastIndexOf('admission')<f.events.indexOf('camera-solar-0'));
  assert.ok(f.events.indexOf('camera-solar-2')<f.events.indexOf('scene'));
});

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
    assert.deepEqual(f.events.filter(e => typeof e === 'string'),
      failed === 'refit' ? ['refit'] : failed === 'monitor' ? ['refit', 'monitor'] : ['refit', 'monitor', 'admission']);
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
