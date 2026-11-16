import test from 'node:test';
import assert from 'node:assert/strict';
import {createExactTerrainRootGpuCache} from '../rhi/exact-terrain-root-cache.mjs';

const selected=[0,1,2,4,5,6,7,10,11,56,57,58,59,72,73,74,76,77,78,80,81,82,89,107,119];
const projection={wordCount:124,words:selected,pack(u){const raw=new Uint32Array(u.buffer,u.byteOffset,u.length);return Uint32Array.from(selected,i=>raw[i]);}};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({failAt=0,width=2,height=1,maxBytes}={}){
  const resources=[],events=[],writes=[],maps=[],loss=deferred();let allocations=0,fencePort=()=>Promise.resolve();
  const allocate=resource=>{if(++allocations===failAt)throw Error('allocation failed');resources.push(resource);return resource;};
  const device={limits:{maxBufferSize:128*1024*1024,maxStorageBufferBindingSize:128*1024*1024,maxTextureDimension2D:4096},lost:loss.promise,
    createBuffer(d){return allocate({descriptor:d,data:new Uint8Array(d.size),mapState:'unmapped',destroyed:0,
      async mapAsync(){maps.push(d.size);events.push('map');this.mapState='mapped';},
      getMappedRange(){assert.equal(this.mapState,'mapped');return this.data.buffer;},unmap(){this.mapState='unmapped';},
      destroy(){this.destroyed++;events.push('destroy:'+d.label);}});},
    createTexture(d){const texture={descriptor:d,destroyed:0,createView(){return {texture};},destroy(){this.destroyed++;events.push('destroy:'+d.label);}};return allocate(texture);},
    queue:{writeBuffer(b,offset,data){const raw=new Uint8Array(data.buffer,data.byteOffset,data.byteLength);b.data.set(raw,offset);writes.push({buffer:b,bytes:raw.slice()});},
      submit(commands){events.push('submit');for(const c of commands)for(const op of c)op();},
      onSubmittedWorkDone(){events.push('fence');return fencePort();}}};
  function encoder(){const ops=[];return {ops,clearBuffer(b,offset,size){ops.push(()=>b.data.fill(0,offset,offset+size));},
    copyBufferToBuffer(a,ao,b,bo,size){assert.equal(size,32);ops.push(()=>b.data.set(a.data.subarray(ao,ao+size),bo));},finish(){return ops;}};}
  function key(){const uniforms=new Float32Array(124);uniforms[0]=width;uniforms[1]=height;uniforms[7]=70;
    return {source:{},sourceGeneration:1,shaderBank:{},view:{},width,height,viewport:[0,0,width,height],eye:0,uniforms,
      sourceFrames:new Float32Array([10,20]),sourceKey:new Uint8Array([1,2]),rayKey:new Uint8Array([3]),samplePhase:new Uint8Array([0])};}
  function pin(k){const p={source:k.source,sourceGeneration:k.sourceGeneration,shaderBank:k.shaderBank,sourceKey:k.sourceKey.slice(),sourceFrames:k.sourceFrames.slice(),
    field:{destroy(){throw Error('Borrowed field destroyed');}},releases:0,release(){this.releases++;events.push('release');}};return p;}
  const make=()=>createExactTerrainRootGpuCache({device,projection,width,height,...(maxBytes===undefined?{}:{maxBytes})});
  return {device,make,key,pin,encoder,resources,events,writes,maps,loss,setFence:fn=>{fencePort=fn;}};
}
function seed(f,cache,writer,{pending=0,invalid=0,overflow=0,queued=pending,wrongEpoch=false}={}){
  const e=f.encoder();let borrowed;
  cache.encodeSeed(writer,e,t=>{borrowed=t;
    const params=new Uint32Array(t.paramsBuffer.data.buffer),n=params[6]*params[7];
    e.ops.push(()=>new Uint32Array(t.ledgerBuffer.data.buffer).set([n,n-pending,pending,invalid,overflow,queued,t.epoch+Number(wrongEpoch),params[3]]));});
  f.device.queue.submit([e.finish()]);return {e,borrowed};
}
async function ready(f,cache,k=f.key()){
  const pin=f.pin(k),writer=cache.prepare(k,pin),{e,borrowed}=seed(f,cache,writer);
  const ledger=await cache.afterSubmit(writer,e,Promise.resolve(null));assert.equal(ledger.ready,true);assert.equal(cache.publish(writer,k),true);
  return {k,pin,writer,borrowed};
}

test('fixed resource ABI/budget preflights before allocation and allocation rollback destroys only owned resources',async()=>{
  const f=fixture(),cache=f.make();assert.equal(f.resources.filter(r=>r.descriptor.format==='rgba32uint').length,2);
  assert.equal(cache.capacity,4096);assert.equal(cache.metadataBytes,144);assert.ok(cache.allocatedBytes<=8*1024*1024);
  assert.equal(f.resources.find(r=>r.descriptor.label==='exact-terrain-root-pending').descriptor.size,4096*112);
  const small=fixture({maxBytes:cache.allocatedBytes-1});assert.throws(()=>small.make(),/before allocation/);assert.equal(small.resources.length,0);
  const huge=fixture({width:4096,height:4096});assert.throws(()=>huge.make(),/byte budget/);assert.equal(huge.resources.length,0);
  const broken=fixture({failAt:5});assert.throws(()=>broken.make(),/allocation failed/);assert.ok(broken.resources.every(r=>r.destroyed===1));
  await cache.dispose();assert.ok(f.resources.every(r=>r.destroyed===1));await cache.dispose();assert.ok(f.resources.every(r=>r.destroyed===1));
});

test('cold frame/params/metadata are private snapshots; only a completed fenced 32B ledger permits publication',async()=>{
  const f=fixture(),cache=f.make(),k=f.key(),original=k.uniforms[7],pin=f.pin(k),writer=cache.prepare(k,pin),fence=deferred();
  k.uniforms[7]=99;assert.equal(f.writes[0].bytes.byteLength,496);assert.equal(new Float32Array(f.writes[0].bytes.buffer)[7],original);k.uniforms[7]=original;
  const {e,borrowed}=seed(f,cache,writer);assert.notEqual(borrowed.uniformBuffer,pin.field);assert.equal(borrowed.fieldBuffer,pin.field);
  f.setFence(()=>fence.promise);const work=cache.afterSubmit(writer,e,Promise.resolve(null));
  assert.throws(()=>cache.publish(writer,k),/fenced complete/);await tick();assert.equal(pin.releases,0);assert.deepEqual(f.maps,[]);
  fence.resolve();assert.equal((await work).ready,true);assert.deepEqual(f.maps,[32]);assert.equal(pin.releases,1);
  assert.equal(cache.publish(writer,k),true);assert.equal(cache.status().published,true);
  assert.ok(f.events.indexOf('fence')<f.events.indexOf('release'));f.setFence(()=>Promise.resolve());await cache.dispose();
});

test('pending remains unpublished; a single explicit advance callback uses retained source and immutable frame',async()=>{
  const f=fixture(),cache=f.make(),k=f.key(),pin=f.pin(k),writer=cache.prepare(k,pin),{e}=seed(f,cache,writer,{pending:1});
  assert.equal((await cache.afterSubmit(writer,e,Promise.resolve())).pending,1);assert.equal(pin.releases,0);
  assert.throws(()=>cache.publish(writer,k),/fenced complete/);const writes=f.writes.length,advance=f.encoder();let calls=0;
  cache.encodeAdvance(writer,advance,t=>{calls++;assert.deepEqual(t.dispatch,[1,1,1]);assert.equal(t.chunkSteps,1024);
    advance.ops.push(()=>{const ledger=new Uint32Array(t.ledgerBuffer.data.buffer);ledger[1]=2;ledger[2]=0;});});
  assert.equal(calls,1);assert.equal(f.writes.length,writes);f.device.queue.submit([advance.finish()]);
  assert.equal((await cache.afterSubmit(writer,advance,Promise.resolve())).ready,true);assert.equal(pin.releases,1);assert.equal(cache.publish(writer,k),true);
  assert.throws(()=>cache.encodeAdvance(writer,f.encoder(),()=>{}),/single explicit/);await cache.dispose();
});

test('warm hits have no allocation/upload/readback; exact reader key and source leases survive through their fence',async()=>{
  const f=fixture(),cache=f.make(),{k}=await ready(f,cache),resources=f.resources.length,writes=f.writes.length,maps=f.maps.length;
  const e=f.encoder(),pin=f.pin(k),reader=cache.acquire(k,e,pin);let target;
  cache.encodeRead(reader,e,t=>{target=t;assert.ok(t.rootView);assert.equal(t.metadataBuffer.descriptor.size,144);assert.equal(t.fieldBuffer,pin.field);});
  assert.equal(f.resources.length,resources);assert.equal(f.writes.length,writes);assert.equal(f.maps.length,maps);
  const other={...k,uniforms:k.uniforms.slice()};other.uniforms[0]++;
  const missedPin=f.pin(other);assert.equal(cache.acquire(other,f.encoder(),missedPin),null);assert.equal(missedPin.releases,0);
  f.device.queue.submit([e.finish()]);const fence=deferred();f.setFence(()=>fence.promise);const wait=cache.afterSubmit(reader,e,Promise.resolve());
  await tick();assert.equal(pin.releases,0);assert.equal(target.rootView.texture.destroyed,0);fence.resolve();await wait;assert.equal(pin.releases,1);
  assert.equal(f.maps.length,maps);f.setFence(()=>Promise.resolve());await cache.dispose();
});

test('two leased snapshots cannot be overwritten; admission refusal preserves the current publication and caller pin',async()=>{
  const f=fixture(),cache=f.make(),{k}=await ready(f,cache),firstE=f.encoder(),firstPin=f.pin(k),first=cache.acquire(k,firstE,firstPin);
  cache.encodeRead(first,firstE,()=>{});
  const k2={...k,samplePhase:new Uint8Array([1])},second=await ready(f,cache,k2),secondE=f.encoder(),secondPin=f.pin(k2),read2=cache.acquire(k2,secondE,secondPin);
  cache.encodeRead(read2,secondE,()=>{});const k3={...k,samplePhase:new Uint8Array([2])},pin3=f.pin(k3);
  assert.throws(()=>cache.prepare(k3,pin3),/both texture slots/);assert.equal(pin3.releases,0);assert.equal(cache.status().published,true);
  assert.equal(second.pin.releases,1);await cache.discard(first,firstE);assert.equal(firstPin.releases,1);
  const writer=cache.prepare(k3,pin3);assert.ok(writer);await cache.cancel(writer);await cache.discard(read2,secondE);await cache.dispose();
});

test('overflow/invalid/incomplete/wrong epoch ledgers reject and release only after submitted fence',async()=>{
  for(const options of [{pending:1,overflow:1},{invalid:1},{wrongEpoch:true},{queued:4097}]){
    const f=fixture(),cache=f.make(),k=f.key(),pin=f.pin(k),writer=cache.prepare(k,pin),{e}=seed(f,cache,writer,options);
    await assert.rejects(cache.afterSubmit(writer,e,Promise.resolve()),/ledger/);assert.equal(pin.releases,1);
    assert.equal(cache.publish(writer,k),false);assert.equal(cache.status().published,false);await cache.dispose();
  }
});

test('source leases must be explicit, exact, fresh and cannot supply mutable borrowed scene uniforms',async()=>{
  const f=fixture(),cache=f.make(),k=f.key();
  for(const edit of [p=>p.source={},p=>p.sourceGeneration++,p=>p.sourceFrames[0]++,p=>p.sourceKey[0]++,p=>p.uniformBuffer={},p=>p.sceneGroup={}]){
    const pin=f.pin(k);edit(pin);assert.throws(()=>cache.prepare(k,pin));assert.equal(pin.releases,0);
  }
  const pin=f.pin(k),writer=cache.prepare(k,pin);await cache.cancel(writer);assert.equal(pin.releases,1);
  assert.throws(()=>cache.prepare(k,pin),/fresh explicit/);await cache.dispose();
});

test('stale/canceled writers cannot publish and dispose waits submitted work while preserving GPU resources',async()=>{
  const f=fixture(),cache=f.make(),k=f.key(),pin=f.pin(k),writer=cache.prepare(k,pin),{e}=seed(f,cache,writer),fence=deferred();
  f.setFence(()=>fence.promise);const work=cache.afterSubmit(writer,e,Promise.resolve());cache.invalidate();
  const closing=cache.dispose();await tick();assert.ok(f.resources.every(r=>r.destroyed===0));assert.equal(pin.releases,0);
  fence.resolve();assert.deepEqual(await work,{ready:false,stale:true});await closing;assert.equal(pin.releases,1);
  assert.ok(f.resources.every(r=>r.destroyed===1));assert.throws(()=>cache.acquire(k,{},f.pin(k)),/closed/);
});

test('validation failure waits fence; failed fences quarantine until successful disposal fence or device loss',async()=>{
  const f=fixture(),cache=f.make(),k=f.key(),pin=f.pin(k),writer=cache.prepare(k,pin),{e}=seed(f,cache,writer),fence=deferred();
  f.setFence(()=>fence.promise);const work=cache.afterSubmit(writer,e,Promise.resolve(Error('validation')));
  await tick();assert.equal(pin.releases,0);fence.resolve();await assert.rejects(work,/submission failed/);assert.equal(pin.releases,1);await cache.dispose();
  const q=fixture(),c=q.make(),key=q.key(),p=q.pin(key),w=c.prepare(key,p),encoded=seed(q,c,w);
  q.setFence(()=>Promise.reject(Error('fence failed')));await assert.rejects(c.afterSubmit(w,encoded.e,Promise.resolve()),/quarantined/);
  assert.equal(p.releases,0);assert.ok(q.resources.every(r=>r.destroyed===0));assert.throws(()=>c.prepare(key,q.pin(key)),/quarantined/);
  await assert.rejects(c.dispose(),/fence failed/);assert.equal(p.releases,0);assert.ok(q.resources.every(r=>r.destroyed===0));
  q.loss.resolve({reason:'destroyed'});await tick();await c.dispose();assert.equal(p.releases,1);assert.ok(q.resources.every(r=>r.destroyed===1));
});

test('unsubmitted encoders require exact discard, async callbacks poison their lease, and cleanup never destroys borrowed fields',async()=>{
  const f=fixture(),cache=f.make(),k=f.key(),pin=f.pin(k),writer=cache.prepare(k,pin),e=f.encoder();
  assert.throws(()=>cache.encodeSeed(writer,e,async()=>{}),/Synchronous/);
  await assert.rejects(cache.dispose(),/Submit or discard/);assert.throws(()=>cache.discard(writer,{}),/matching encoder/);
  await cache.discard(writer,e);assert.equal(pin.releases,1);await cache.dispose();
  for(const flag of ['gpuCompletionProven','sourceAuthenticityProven','firstRootCertified','runtimeAdmitted'])assert.equal(cache[flag],false);
});
