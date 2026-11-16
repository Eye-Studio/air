import test from 'node:test';
import assert from 'node:assert/strict';
import {createExactTerrainCacheRhiQa} from '../tools/helpers/exact-terrain-cache-rhi-qa.mjs';
import {createExactTerrainRootKeyCapture} from '../engine/render/exact-terrain-root-key.mjs';

const words=[0,1,2,4,5,6,7,10,11,56,57,58,59,72,73,74,76,77,78,80,81,82,89,107,119];
const projection={wordCount:124,words,pack(u){const raw=new Uint32Array(u.buffer,u.byteOffset,u.length);return Uint32Array.from(words,i=>raw[i]);}};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({pendingStages=0,pipelineFailure=false}={}){
  const events=[],buffers=[],pins=[],saves=[],keyCapture=createExactTerrainRootKeyCapture({projection}),records=new WeakMap();
  let fence=()=>Promise.resolve(),current=null,published=null,coldIndex=0,disposed=false;
  const device={queue:{writeBuffer(b,o,data){b.bytes.set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength),o);events.push('upload');},
    submit(){events.push('submit');},onSubmittedWorkDone(){events.push('fence');return fence();}},
    createBuffer(d){const b={descriptor:d,bytes:new Uint8Array(d.size),destroyed:0,destroy(){this.destroyed++;events.push('destroy-field');}};buffers.push(b);return b;},
    createCommandEncoder(){return {finish(){return {};}};},pushErrorScope(){events.push('scope');},async popErrorScope(){events.push('pop');return null;}};
  const pipelines={metadataBytes:144,projection,
    encodeSeed(t){events.push(['seed',t]);},encodeAdvance(t){events.push(['advance',t]);},encodeRead(t){events.push(['read',t]);return true;}};
  const fakeOwner={
    prepare(ctx,pin){const lease={};current={lease,key:keyCapture.capture(ctx),pin,phase:'prepared'};records.set(lease,current);return lease;},
    encodeSeed(lease,encoder,callback){const r=records.get(lease);r.encoder=encoder;r.phase='encoded';callback({encoder,uniformBuffer:{private:true},fieldBuffer:r.pin.field,dispatch:[1,1,1]});},
    encodeAdvance(lease,encoder,callback){const r=records.get(lease);r.encoder=encoder;r.phase='encoded';callback({encoder,uniformBuffer:{private:true},fieldBuffer:r.pin.field,dispatch:[1,1,1]});},
    acquire(ctx,encoder,pin){if(!published||!keyCapture.equals(published,keyCapture.capture(ctx)))return null;
      const lease={},r={lease,key:published,pin,encoder,phase:'acquired',reader:true};records.set(lease,r);return lease;},
    encodeRead(lease,encoder,callback){const r=records.get(lease);assert.equal(encoder,r.encoder);r.phase='encoded';callback({encoder,rootView:{texture:true},metadataBuffer:{metadata:true}});},
    async afterSubmit(lease,encoder,validation){
      const r=records.get(lease);assert.equal(r.encoder,encoder);r.phase='waiting';
      const values=await Promise.allSettled([validation,device.queue.onSubmittedWorkDone()]);
      const bad=values.find(x=>x.status==='rejected');if(bad)throw bad.reason;
      if(values[0].value!==null&&values[0].value!==undefined){await r.pin.release();r.phase='retired';throw values[0].value;}
      if(r.reader){await r.pin.release();r.phase='retired';return {released:true};}
      const ready=coldIndex++>=pendingStages;r.phase=ready?'ready':'pending';if(ready)await r.pin.release();
      return Object.freeze({ready,initialized:2,completed:ready?2:1,pending:ready?0:1,invalid:0,overflow:0,queued:ready?0:1,epoch:1,view:1});
    },
    publish(lease,ctx){const r=records.get(lease);assert.equal(r.phase,'ready');assert.ok(keyCapture.equals(r.key,keyCapture.capture(ctx)));published=r.key;current=null;return true;},
    async discard(lease,encoder){const r=records.get(lease);assert.equal(r.encoder,encoder);await r.pin.release();r.phase='retired';if(current===r)current=null;events.push('discard');},
    async cancel(lease){const r=records.get(lease);await r.pin.release();r.phase='retired';current=null;events.push('cancel');},
    status(){return {writer:current?.phase??null,published:!!published,destroyed:disposed};},
    async dispose(){events.push('cache-dispose');await device.queue.onSubmittedWorkDone();if(current)await current.pin.release();disposed=true;}
  };
  const packet=new Float32Array(16);packet[0]=4;
  const sourceFrames=new Float32Array([10,20]),sourceKey=new Uint8Array([1,2]);
  const options={device,packet,sourceFrames,sourceKey,rayKey:new Uint8Array([3]),samplePhase:new Uint8Array([0]),
    sourceIdentity:{source:1},sourceGeneration:1,shaderBankIdentity:{bank:1},viewSlotIdentity:{slot:0},width:2,height:1,
    sourceLeaseProvider(request){const p={source:request.source,sourceGeneration:request.sourceGeneration,shaderBank:request.shaderBank,
      sourceFrames:request.sourceFrames,sourceKey:request.sourceKey,field:request.kind==='cold'?request.fieldBuffer:{actualScene:request.sceneBindGroup},
      releases:0,release(){this.releases++;events.push('release');}};pins.push(p);return p;},
    save:async(n,v)=>saves.push([n,v]),ownerFactory:o=>{events.push(['owner',o]);return fakeOwner;},
    pipelineFactory:async o=>{events.push(['pipelines',o]);if(pipelineFailure)throw Error('pipeline error');return pipelines;}};
  const helper=createExactTerrainCacheRhiQa(options),uniforms=new Float32Array(124);uniforms[0]=2;uniforms[1]=1;uniforms[7]=70;
  const viewport={x:0,y:0,width:2,height:1};
  const inputs=()=>({encoder:device.createCommandEncoder(),sceneBindGroup:{scene:true},primaryBindGroup:{primary:true},uniforms:uniforms.slice(),viewport:{...viewport},
    targetWidth:2,targetHeight:1,targetGeneration:1,viewSlot:0});
  return {helper,options,device,events,buffers,pins,saves,pipelines,fakeOwner,uniforms,viewport,inputs,setFence:p=>{fence=p;}};
}
const prepared=async options=>{const f=fixture(options);await f.helper.prepare({source:'actual-source',selector:{},resourceContracts:{},sceneBindGroupLayout:{},primaryBindGroupLayout:{}});return f;};
async function filled(options){const f=await prepared(options);await f.helper.coldFill({uniforms:f.uniforms,viewport:f.viewport});return f;}

test('adapter/owner are injected ports; private field copies upload exactly once, never per warm hit',async()=>{
  const f=await prepared();f.options.packet[0]=99;f.options.sourceFrames[0]=99;f.options.sourceKey[0]=99;
  assert.equal(new Float32Array(f.buffers[0].bytes.buffer)[0],4);assert.equal(f.helper.status().fieldUploads,1);
  assert.equal(f.events.filter(x=>Array.isArray(x)&&x[0]==='pipelines').length,1);
  assert.equal(f.events.filter(x=>Array.isArray(x)&&x[0]==='owner').length,1);
  await f.helper.coldFill({uniforms:f.uniforms,viewport:f.viewport});assert.equal(f.pins[0].field,f.buffers[0]);
  assert.deepEqual(Array.from(f.pins[0].sourceFrames),[10,20]);assert.deepEqual(Array.from(f.pins[0].sourceKey),[1,2]);
  await f.helper.dispose();assert.equal(f.buffers[0].destroyed,1);
});

test('coldFill advances explicitly at most four times and retains only readiness counters',async()=>{
  const f=await prepared({pendingStages:2}),r=await f.helper.coldFill({uniforms:f.uniforms,viewport:f.viewport});
  assert.equal(r.advances,2);assert.deepEqual(r.ledgers.map(x=>x.stage),['seed','advance','advance']);
  assert.ok(Object.isFrozen(r.ledgers[0].readiness));assert.equal(f.helper.status().published,true);
  assert.equal(f.events.filter(x=>x==='submit').length,3);assert.equal(f.pins[0].releases,1);
  assert.equal(f.saves[0][0],'exact-terrain-cold-ledgers.json');await f.helper.dispose();
  const failed=await prepared({pendingStages:99});await assert.rejects(failed.helper.coldFill({uniforms:failed.uniforms,viewport:failed.viewport}),/Pending after bounded/);
  assert.equal(failed.events.filter(x=>x==='submit').length,5);assert.equal(failed.helper.status().published,false);assert.equal(failed.pins[0].releases,1);
  await failed.helper.dispose();
});

test('warm callback forwards actual groups, current Sun uniforms retain key, submission lifecycle is not raster beginFrame',async()=>{
  const f=await filled(),input=f.inputs();input.uniforms[8]=123;const uploads=f.events.filter(x=>x==='upload').length;
  f.helper.beginWarmFrame();assert.equal(f.helper.encodeWarmPrimary(input),true);
  const target=f.events.find(x=>Array.isArray(x)&&x[0]==='read')[1];
  assert.equal(target.encoder,input.encoder);assert.equal(target.sceneBindGroup,input.sceneBindGroup);assert.equal(target.primaryBindGroup,input.primaryBindGroup);
  assert.deepEqual(target.viewport,input.viewport);assert.equal(f.events.filter(x=>x==='upload').length,uploads);
  f.device.queue.submit([input.encoder.finish()]);await f.helper.afterWarmSubmit(Promise.resolve(null));
  assert.equal(f.helper.status().warmFrames,1);assert.equal(f.pins[1].releases,1);await f.helper.dispose();
});

test('camera/source-generation/phase mismatches throw, probes are CPU-only with no fake upload or pin',async()=>{
  const f=await filled(),before=f.pins.length,uploads=f.events.filter(x=>x==='upload').length;
  const moved=f.uniforms.slice();moved[4]=1;
  assert.deepEqual(f.helper.probeKey({uniforms:moved,viewport:f.viewport}),{accepted:false,cpuAdmissionOnly:true,gpuWork:0,uploads:0});
  assert.equal(f.helper.probeKey({uniforms:f.uniforms,viewport:f.viewport,physical:{sourceGeneration:2}}).accepted,false);
  for(const mode of ['camera','source','phase']){
    f.helper.beginWarmFrame(mode==='source'?{sourceGeneration:2}:{});const input=f.inputs();
    if(mode==='camera')input.uniforms[4]=1;if(mode==='phase')input.uniforms[107]=1;
    assert.throws(()=>f.helper.encodeWarmPrimary(input),/key miss/);await f.helper.discardWarm();
  }
  assert.equal(f.pins.length,before);assert.equal(f.events.filter(x=>x==='upload').length,uploads);await f.helper.dispose();
});

test('afterWarmSubmit validation must be explicit; never-submitted work must discard before disposal',async()=>{
  const f=await filled(),input=f.inputs();f.helper.beginWarmFrame();f.helper.encodeWarmPrimary(input);
  assert.throws(()=>f.helper.afterWarmSubmit(null),/validation promise/);
  await assert.rejects(f.helper.dispose(),/Discard never-submitted/);await f.helper.discardWarm();
  assert.equal(f.pins[1].releases,1);assert.equal(f.helper.status().warmFrames,0);await f.helper.dispose();
});

test('source release and owned-field destruction wait for submitted fences; disposal never frees early',async()=>{
  const f=await filled(),input=f.inputs(),fence=deferred();f.helper.beginWarmFrame();f.helper.encodeWarmPrimary(input);
  f.device.queue.submit([input.encoder.finish()]);f.setFence(()=>fence.promise);
  const work=f.helper.afterWarmSubmit(Promise.resolve()),closing=f.helper.dispose();await tick();
  assert.equal(f.pins[1].releases,0);assert.equal(f.buffers[0].destroyed,0);fence.resolve();await work;await closing;
  assert.equal(f.pins[1].releases,1);assert.equal(f.buffers[0].destroyed,1);
  assert.ok(f.events.indexOf('cache-dispose')<f.events.indexOf('destroy-field'));await f.helper.dispose();
});

test('failed disposal fence preserves private field until recovery; compiler failure never uploads',async()=>{
  const f=await filled();f.setFence(()=>Promise.reject(Error('fence failed')));
  await assert.rejects(f.helper.dispose(),/fence failed/);assert.equal(f.buffers[0].destroyed,0);
  f.setFence(()=>Promise.resolve());await f.helper.dispose();assert.equal(f.buffers[0].destroyed,1);
  const broken=fixture({pipelineFailure:true});await assert.rejects(broken.helper.prepare({}),/pipeline error/);
  assert.equal(broken.buffers.length,0);assert.equal(broken.helper.status().fieldUploads,0);await broken.helper.dispose();
});

test('adapter failure poisons only unsubmitted warm frame; strict limits and no qualification claims',async()=>{
  const f=await filled();f.pipelines.encodeRead=()=>{throw Error('bind failed');};f.helper.beginWarmFrame();
  assert.throws(()=>f.helper.encodeWarmPrimary(f.inputs()),/bind failed/);await f.helper.discardWarm();assert.equal(f.pins[1].releases,1);
  const status=f.helper.status();for(const key of ['gpuValidated','sourceAuthenticityProven','qualityAccepted','performanceAccepted','runtimeActivated'])assert.equal(status[key],false);
  await f.helper.dispose();const g=await prepared();await assert.rejects(g.helper.coldFill({uniforms:g.uniforms,viewport:g.viewport,maxAdvances:5}),/at most four/);await g.helper.dispose();
});
