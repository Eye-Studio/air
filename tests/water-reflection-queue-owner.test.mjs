import test from 'node:test';
import assert from 'node:assert/strict';
import {createWaterReflectionQueue} from '../rhi/water-reflection-queue.mjs';

const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const identity=()=>Float32Array.of(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1);
const frame=()=>({normalToRender:identity(),viewProjection:identity(),inverseViewProjection:identity(),originToRender:[10,20,30],eye:[0,2,-73.5],tolerance:.01,width:8,height:4,maxDistance:512});
function fixture({endpoints=false,endpointRetirement,endpointEncodeError,admission=false,wave:waveMode=false,diagnostics=false}={}){
  const buffers=[],events=[],pipelines=[],scopes=[];
  const encoder={finish(){return {};},copyBufferToBuffer(a,x,b,y,size){new Uint8Array(b.data,y,size).set(new Uint8Array(a.data,x,size));},
    beginComputePass(d){events.push(d.label);return {setPipeline(){},setBindGroup(i,b){events.push(['compute-group',i,b]);},dispatchWorkgroups(n){events.push(['dispatch',n]);},end(){}};},
    beginRenderPass(d){events.push(d.label);return {setPipeline(){},setBindGroup(){},draw(...args){events.push(['draw',...args]);},end(){}};}};
  const device={limits:{},lost:new Promise(()=>{}),
    pushErrorScope(){events.push('push');},popErrorScope(){events.push('pop');return Promise.resolve(scopes.shift()??null);},
    createBindGroupLayout(d){return d;},createPipelineLayout(d){return d;},createShaderModule(d){return d;},
    async createComputePipelineAsync(d){pipelines.push(d);return {getBindGroupLayout(i){return {index:i};}};},
    async createRenderPipelineAsync(d){pipelines.push(d);return {getBindGroupLayout(i){return {index:i};}};},
    createBindGroup(d){return d;},createCommandEncoder(){return encoder;},
    createTexture(d){return {...d,width:d.size[0],height:d.size[1],createView(){return {};},destroy(){}};},
    createBuffer(d){const data=new ArrayBuffer(d.size);const b={...d,data,destroyed:0,mapGate:null,
      async mapAsync(){events.push('map');if(this.mapGate)await this.mapGate;},getMappedRange(){return data;},
      unmap(){events.push('unmap');},destroy(){this.destroyed++;}};buffers.push(b);return b;},
    queue:{writeBuffer(b,offset,value){new Uint8Array(b.data).set(new Uint8Array(value.buffer,value.byteOffset,value.byteLength),offset);},
      submit(){events.push('submit');},onSubmittedWorkDone(){events.push('fence');return Promise.resolve();}},
  };
  const endpointEvents=[];let endpointRequest;
  const endpointToken={serial:7},endpointBuffer={size:4*176};
  const endpointOwner={
    encodeGpu(e,options){endpointEvents.push('encode');events.push('endpoint encode');
      if(endpointEncodeError)throw endpointEncodeError;
      endpointRequest=options.requestOwner.getBinding(e,options.requestToken);return endpointToken;},
    getBinding(e,t){assert.equal(e,encoder);assert.equal(t,endpointToken);return {buffer:endpointBuffer,size:4*176,count:4,owner:17,serial:7};},
    submitted(t,gates){assert.equal(t,endpointToken);endpointEvents.push('submitted');
      return endpointRetirement??Promise.all([gates.validation,gates.done]);},
    abandon(t,e){assert.equal(t,endpointToken);assert.equal(e,encoder);endpointEvents.push('abandon');},
    async dispose(){endpointEvents.push('dispose');},
  };
  const texture=()=>({createView(){return {};}});
  const attachments=()=>({sceneBindGroup:{scene:1},colorTexture:texture(),metricTexture:texture(),dryColor:texture(),dryDistance:texture(),planes:{}});
  let local,wave,captured;
  const admissionOwner={prepare(input){captured=input;return {};},encode(){
    // Injected layout fixture, not an execution of GPU intersection arithmetic.
    const q=new Uint32Array(captured.queueBuffer.data);q[0]=1;
    const a=new Uint32Array(local.data);a[2]=256;a[3]=2048;a[19]=1;a.set([captured.queueOwner,captured.queueSerial,1,2],20);
    const w=new Uint32Array(wave.data);w.set([captured.queueOwner,captured.queueSerial,1,2,2,7,3,6]);
    new Float32Array(wave.data).set([2,2.001,.25,.251,.25,.251],8);
    if(diagnostics){new Float32Array(wave.data)[19]=2;new Float32Array(wave.data)[23]=1;}
  },getBinding(){return {buffer:local,size:4*96,waveHits:{buffer:wave,size:4*96,stride:96}};},
  abort(){},async retire(t,proof){await proof;},async dispose(){local.destroy();wave.destroy();}};
  return {device,buffers,events,pipelines,encoder,attachments,scopes,endpointEvents,getEndpointRequest:()=>endpointRequest,
    wave:()=>wave,local:()=>local,
    create:()=>createWaterReflectionQueue(device,{source:'canonical',sceneLayout:{},capacity:4,
      ...(waveMode?{waveContinuation:true,createWaveOwner:async()=>({encode(){throw Error('wave pre-reservation rejection');},
        discardUnsubmitted(){events.push('wave-abort-empty');},async dispose(){events.push('wave-dispose');}})}:{}),
      ...(admission?{triangleWitness:true,...(diagnostics?{workDiagnostics:true}:{}),async createAdmissionOwner(d,options){
        assert.equal(options.workDiagnostics===true,diagnostics);
        local=device.createBuffer({size:4*96,usage:128|4});wave=device.createBuffer({size:4*96,usage:128|4});return admissionOwner;}}:{}),
      ...(endpoints?{endpointStages:{canonical:true},async createEndpointOwner(d,options){
        assert.equal(d,device);assert.equal(options.capacity,4);assert.equal(options.gpuRequests,true);
        assert.deepEqual(options.stages,{canonical:true});return endpointOwner;}}:{})})};
}

test('pre-reservation wave rejection still abandons parent endpoint and admission',async()=>{
  const f=fixture({endpoints:true,admission:true,wave:true}),owner=await f.create(),token={};
  const geometry={vertexCount:3,vertices:{},indices:{},basePositions:{}};
  owner.beginFrame(token,{...frame(),waterOptics:[.1,.2,.3,1.333],producer:{getBinding:()=>geometry},geometryToken:{meshCenter:[0,0]}});
  assert.throws(()=>owner.encodeResolve(token,f.encoder,f.attachments()),/pre-reservation rejection/);
  owner.abortFrame(token);assert.ok(f.events.includes('wave-abort-empty'));
  assert.deepEqual(f.endpointEvents,['encode','abandon']);await owner.dispose();
});

test('manual nearest sidecar decode preserves intervals and rejects foreign queue identity',async()=>{
  for(const mutate of [false,true]){
    const f=fixture({endpoints:true,admission:true}),owner=await f.create(),token={};
    const geometry={vertexCount:3,vertices:{},indices:{},basePositions:{}};
    owner.beginFrame(token,{...frame(),producer:{getBinding:()=>geometry},geometryToken:{meshCenter:[0,0]}});
    owner.encodeResolve(token,f.encoder,f.attachments());
    await owner.retireFrame(token,{validation:Promise.resolve(null),done:Promise.resolve()});
    if(mutate){new Uint32Array(f.wave().data)[0]++;await assert.rejects(owner.inspect(),/nearest interface inspection frame mismatch/);}
    else{
      const result=await owner.inspect(),hit=result.sampledRequests[0].localAdmission.nearest;
      assert.equal(hit.state,2);assert.equal(hit.triangle,7);assert.deepEqual([hit.visits,hit.tested],[3,6]);
      assert.equal(hit.distance[0],2);assert.ok(hit.distance[1]>2);
      assert.ok(result.sampledRequests[0].localAdmission.endpointCandidate);
      assert.equal(result.traversalWork.records,1);assert.equal(result.traversalWork.metrics.visits.total,3);
      assert.equal(result.traversalWork.metrics.tested.total,6);assert.equal(result.traversalWork.instrumented,false);
    }
    await owner.dispose();
  }
});

test('manual counter decode is opt-in, stamped and rejects impossible values without clamping',async()=>{
  const f=fixture({endpoints:true,admission:true,diagnostics:true}),owner=await f.create(),token={};
  const geometry={vertexCount:3,vertices:{},indices:{},basePositions:{}};
  owner.beginFrame(token,{...frame(),producer:{getBinding:()=>geometry},geometryToken:{meshCenter:[0,0]}});
  owner.encodeResolve(token,f.encoder,f.attachments());
  await owner.retireFrame(token,{validation:Promise.resolve(null),done:Promise.resolve()});
  const result=await owner.inspect();assert.equal(result.traversalWork.instrumented,true);
  assert.equal(result.traversalWork.metrics.nodeBoxTests.total,2);assert.equal(result.traversalWork.metrics.triangleIntersections.total,1);
  new Float32Array(f.wave().data)[23]=7;
  await assert.rejects(owner.inspect(),/traversal profile counters/);await owner.dispose();
});

test('actual world-radiance mode consumes GPU requests and binds no primary-screen color/depth',async()=>{
  const f=fixture({endpoints:true}),owner=await f.create(),token={};owner.beginFrame(token,frame());
  const a=f.attachments();delete a.dryColor;delete a.dryDistance;delete a.planes;
  owner.encodeResolve(token,f.encoder,a);
  assert.deepEqual(f.buffers.map(b=>b.size),[32+4*96,240,4*48,16]);
  const request=f.getEndpointRequest();assert.equal(request.buffer,f.buffers[2]);
  assert.deepEqual([request.count,request.size,request.serial],[4,192,1]);
  assert.deepEqual(Array.from(new Uint32Array(f.buffers[3].data)),[17,7,4,0]);
  assert.ok(f.events.indexOf('water reflection request compaction')<f.events.indexOf('endpoint encode'));
  assert.ok(f.events.indexOf('endpoint encode')<f.events.indexOf('water reflection HDR correction'));
  assert.equal(f.pipelines[0].compute.entryPoint,'waterReflectionEndpointRequestsMain');
  assert.equal(f.pipelines[1].fragment.entryPoint,'waterReflectionEndpointResolveFS');
  await owner.retireFrame(token,{validation:Promise.resolve(null),done:Promise.resolve()});
  await owner.dispose();assert.deepEqual(f.endpointEvents,['encode','submitted','dispose']);
  assert.ok(f.buffers.every(b=>b.destroyed===1));assert.ok(!f.events.includes('map'));
});

test('injected UNKNOWN diagnostics retain state and rank actual traversal counters',async()=>{
  const f=fixture({endpoints:true,admission:true}),owner=await f.create(),token={};
  const geometry={vertexCount:3,vertices:{},indices:{},basePositions:{}};
  owner.beginFrame(token,{...frame(),producer:{getBinding:()=>geometry},geometryToken:{meshCenter:[0,0]}});
  owner.encodeResolve(token,f.encoder,f.attachments());
  await owner.retireFrame(token,{validation:Promise.resolve(null),done:Promise.resolve()});
  const queue=new Uint32Array(f.buffers.find(b=>b.label==='water sparse reflection queue').data),
    local=new Uint32Array(f.local().data),wave=new Uint32Array(f.wave().data);
  const firstLocal=local.slice(0,24),firstWave=wave.slice(0,24);queue[0]=4;
  for(let i=0;i<4;i++){
    const at=i*24;local.set(firstLocal,at);local[at+22]=i+1;local[at+23]=0;
    wave.set(firstWave,at);wave[at+2]=i+1;wave[at+3]=0;wave[at+4]=0;wave[at+6]=[12,256,0,99][i];
    queue[8+i*24+20]=i;
  }
  const report=await owner.inspect();
  assert.deepEqual(report.unresolvedRequests.map(r=>r.localAdmission.nearest.visits),[256,99,12,0]);
  assert.ok(report.unresolvedRequests.every(r=>r.localAdmission.status===0&&r.localAdmission.nearest.state===0));
  assert.deepEqual(report.admittedRequests,[]);await owner.dispose();
});

test('endpoint result retirement holds queue inputs after the parent fence resolves',async()=>{
  const hold=deferred(),f=fixture({endpoints:true,endpointRetirement:hold.promise}),owner=await f.create(),token={};
  owner.beginFrame(token,frame());owner.encodeResolve(token,f.encoder,f.attachments());
  const retired=owner.retireFrame(token,{validation:Promise.resolve(null),done:Promise.resolve()});
  await Promise.resolve();assert.throws(()=>owner.beginFrame({},frame()),/busy/);
  const close=owner.dispose();await Promise.resolve();assert.ok(f.buffers.every(b=>b.destroyed===0));
  hold.resolve();await retired;await close;assert.ok(f.buffers.every(b=>b.destroyed===1));
});

test('QA copy cannot publish results before the captured producer validation completes',async()=>{
  const gate=deferred(),f=fixture({endpoints:true}),owner=await f.create(),token={};
  owner.beginFrame(token,frame());owner.encodeResolve(token,f.encoder,f.attachments());
  const retired=owner.retireFrame(token,{validation:gate.promise,done:Promise.resolve()});
  const inspected=owner.inspect();let settled=false;inspected.finally(()=>{settled=true;}).catch(()=>{});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);
  gate.reject(Error('producer validation failed'));
  await assert.rejects(retired,/producer validation failed/);
  await assert.rejects(inspected,/producer validation failed/);
  await owner.dispose();
});

test('aborting an unsubmitted reflection frame abandons its exact endpoint encoder',async()=>{
  const f=fixture({endpoints:true}),owner=await f.create(),token={};
  owner.beginFrame(token,frame());owner.encodeResolve(token,f.encoder,f.attachments());
  owner.abortFrame(token);assert.deepEqual(f.endpointEvents,['encode','abandon']);await owner.dispose();
});

test('endpoint failures quarantine reflection ownership rather than allowing reuse',async()=>{
  const hold=deferred(),f=fixture({endpoints:true,endpointRetirement:hold.promise}),owner=await f.create(),token={};
  owner.beginFrame(token,frame());owner.encodeResolve(token,f.encoder,f.attachments());
  const retired=owner.retireFrame(token,{validation:Promise.resolve(null),done:Promise.resolve()});
  hold.reject(Error('endpoint validation refused'));await assert.rejects(retired,/endpoint validation refused/);
  assert.throws(()=>owner.beginFrame({},frame()),/closed/);assert.ok(f.buffers.every(b=>b.destroyed===0));
  await owner.dispose();assert.equal(f.endpointEvents.at(-1),'dispose');assert.ok(f.buffers.every(b=>b.destroyed===1));
});

test('queue construction rollback also retires an already prepared endpoint owner',async()=>{
  const f=fixture({endpoints:true});f.scopes.push(Error('request pipeline invalid'));
  await assert.rejects(f.create(),/request pipeline invalid/);assert.deepEqual(f.endpointEvents,['dispose']);
  assert.equal(f.buffers.length,0);
});

test('partial endpoint encoding failure prevents further request uploads until disposal',async()=>{
  const f=fixture({endpoints:true,endpointEncodeError:Error('endpoint encoding failed')}),owner=await f.create(),token={};
  owner.beginFrame(token,frame());assert.throws(()=>owner.encodeResolve(token,f.encoder,f.attachments()),/endpoint encoding failed/);
  owner.abortFrame(token);assert.throws(()=>owner.beginFrame({},frame()),/closed/);
  assert.ok(f.buffers.every(b=>b.destroyed===0));await owner.dispose();
  assert.deepEqual(f.endpointEvents,['encode','dispose']);assert.ok(f.buffers.every(b=>b.destroyed===1));
});

test('world-radiance inspection labels request-only evidence and selects bounded downward examples',async()=>{
  const f=fixture({endpoints:true}),owner=await f.create(),token={};owner.beginFrame(token,frame());
  owner.encodeResolve(token,f.encoder,{enabled:false});
  await owner.retireFrame(token,{validation:Promise.resolve(null),done:Promise.resolve()});
  const u=new Uint32Array(f.buffers[0].data),v=new Float32Array(u.buffer);u[0]=2;
  v[8+5]=1;v[8+24+5]=-1;
  const result=await owner.inspect();assert.equal(result.scope,'water-reflection-requests');
  assert.equal(result.radianceSource,'world-opaque-direct');assert.equal(result.counts,undefined);
  assert.deepEqual(result.sampledRequests.map(r=>r.localDirectionY),[-1,1]);
  assert.equal(result.sampledRequests[0].status,undefined);await owner.dispose();
});

test('bounded owner packs immutable 32B/96B queue and 240B frame; correction is additive RGB only',async()=>{
  const f=fixture(),owner=await f.create(),token={},input=frame();owner.beginFrame(token,input);
  assert.equal(f.buffers[0].size,32+4*96);assert.equal(f.buffers[1].size,240);
  const words=new Uint32Array(f.buffers[0].data);assert.deepEqual(Array.from(words.slice(0,6)),[0,0,4,1,8,4]);
  assert.equal(words[7],1);assert.ok(words[6]>0);
  input.originToRender[0]=999;assert.equal(new Float32Array(f.buffers[1].data)[32],10);
  const target=f.pipelines[1].fragment.targets[0];assert.equal(target.writeMask,7);
  assert.deepEqual(target.blend.color,{operation:'add',srcFactor:'one',dstFactor:'one'});
  owner.encodeResolve(token,f.encoder,f.attachments());
  assert.ok(f.events.indexOf('water unresolved scene geometry')<f.events.indexOf('water reflection HDR correction'));
  assert.deepEqual(f.events.find(e=>Array.isArray(e)&&e[0]==='dispatch'),['dispatch',1]);
  await owner.retireFrame(token,{validation:Promise.resolve(null),done:Promise.resolve()});await owner.dispose();
  assert.deepEqual(f.buffers.map(b=>b.destroyed),[1,1]);
});

test('off switch encodes neither geometry nor correction, and overlapping frames reject',async()=>{
  const f=fixture(),owner=await f.create(),token={};owner.beginFrame(token,frame());
  assert.throws(()=>owner.beginFrame({},frame()),/busy/);
  assert.equal(owner.getRequestTargets(token).length,2);
  owner.encodeResolve(token,f.encoder,{enabled:false});
  assert.ok(!f.events.includes('water unresolved scene geometry'));
  const check=deferred(),done=deferred(),job=owner.retireFrame(token,{validation:check.promise,done:done.promise});
  done.resolve();await Promise.resolve();assert.throws(()=>owner.beginFrame({},frame()),/busy/);
  check.resolve(null);await job;const next={};owner.beginFrame(next,frame());owner.abortFrame(next);await owner.dispose();
});

test('failed fence retains all storage until a successful retry; validation failure drains fence',async()=>{
  const f=fixture(),owner=await f.create(),token={};owner.beginFrame(token,frame());owner.encodeResolve(token,f.encoder,{enabled:false});
  await assert.rejects(owner.retireFrame(token,{validation:Promise.resolve(null),done:Promise.reject(Error('fence failed'))}),/fence failed/);
  f.device.queue.onSubmittedWorkDone=()=>Promise.reject(Error('not retired'));
  await assert.rejects(owner.dispose(),/not retired/);assert.deepEqual(f.buffers.map(b=>b.destroyed),[0,0]);
  f.device.queue.onSubmittedWorkDone=()=>Promise.resolve();await owner.dispose();assert.deepEqual(f.buffers.map(b=>b.destroyed),[1,1]);
});

test('manual inspection bounds output to selected pixels and never maps normal frames',async()=>{
  const f=fixture(),owner=await f.create(),token={};owner.beginFrame(token,frame());owner.encodeResolve(token,f.encoder,{enabled:false});
  await owner.retireFrame(token,{validation:Promise.resolve(null),done:Promise.resolve()});assert.ok(!f.events.includes('map'));
  const u=new Uint32Array(f.buffers[0].data),v=new Float32Array(u.buffer);u[0]=1;u[1]=1;u[8+12]=1;u[8+20]=2*8+4;v[8+11]=13.463;
  const stats=await owner.inspect({x:.5,y:.5});assert.equal(stats.count,1);assert.equal(stats.overflow,1);
  assert.deepEqual(stats.pixel,[4,2]);assert.equal(stats.selected.length,1);assert.equal(stats.selected[0].status,1);
  assert.equal(f.buffers[2].destroyed,1);await owner.dispose();
});

test('dispose joins mapped QA read and destroys no in-flight readback',async()=>{
  const f=fixture(),owner=await f.create(),map=deferred(),createBuffer=f.device.createBuffer;
  const token={};owner.beginFrame(token,frame());owner.encodeResolve(token,f.encoder,{enabled:false});
  await owner.retireFrame(token,{validation:Promise.resolve(null),done:Promise.resolve()});
  f.device.createBuffer=d=>{const b=createBuffer(d);b.mapGate=map.promise;return b;};
  const read=owner.inspect(),dispose=owner.dispose();assert.equal(owner.dispose(),dispose);
  for(let i=0;i<8;i++)await Promise.resolve();assert.deepEqual(f.buffers.map(b=>b.destroyed),[0,0,0]);
  map.resolve();await read;await dispose;assert.deepEqual(f.buffers.map(b=>b.destroyed),[1,1,1]);
});

test('construction errors roll back storage; attachment aliases reject before query dispatch',async()=>{
  const bad=fixture();bad.scopes.push(null,Error('invalid bindings'));await assert.rejects(bad.create(),/invalid bindings/);
  assert.deepEqual(bad.buffers.map(b=>b.destroyed),[1,1]);
  const f=fixture(),owner=await f.create(),token={};owner.beginFrame(token,frame());const a=f.attachments();a.dryColor=a.colorTexture;
  assert.throws(()=>owner.encodeResolve(token,f.encoder,a),/alias/);owner.abortFrame(token);await owner.dispose();
});

test('failed QA copy fences retain readback until a fresh disposal fence succeeds',async()=>{
  const f=fixture(),owner=await f.create(),token={};owner.beginFrame(token,frame());owner.encodeResolve(token,f.encoder,{enabled:false});
  await owner.retireFrame(token,{validation:Promise.resolve(null),done:Promise.resolve()});
  f.device.queue.onSubmittedWorkDone=()=>Promise.reject(Error('copy still active'));
  await assert.rejects(owner.inspect(),/copy still active/);assert.deepEqual(f.buffers.map(b=>b.destroyed),[0,0,0]);
  await assert.rejects(owner.dispose(),/copy still active/);assert.deepEqual(f.buffers.map(b=>b.destroyed),[0,0,0]);
  f.device.queue.onSubmittedWorkDone=()=>Promise.resolve();await owner.dispose();assert.deepEqual(f.buffers.map(b=>b.destroyed),[1,1,1]);
});
