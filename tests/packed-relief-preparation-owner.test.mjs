import test from 'node:test';
import assert from 'node:assert/strict';
import {Worker} from 'node:worker_threads';
import {createPackedReliefPreparationOwner} from '../engine/world/packed-relief-preparation-owner.mjs';
import {preparePackedReliefRequest} from '../engine/world/packed-relief-preparation.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
const R=6371000;
function request(){
  const packet=new Float32Array(24);packet.set([1,1,4,2,0,400,2,100,100]);packet.fill(100,16);
  return {packet,frame:{cameraPosition:[0,0,R+20],bodyCenter:[0,0,0],bodyRadius:R,cameraHeight:20},
    latitude:[-.001,.001],longitude:[-.001,.001],policy:{initialSegments:2}};
}
function harness(deadlineMs=10000){
  const workers=[];
  const owner=createPackedReliefPreparationOwner({deadlineMs,createWorker(){
    const listeners=new Map(),w={jobs:[],dead:0,addEventListener:(k,f)=>listeners.set(k,f),
      removeEventListener:(k)=>listeners.delete(k),terminate(){this.dead++;},
      postMessage(data,transfer){this.jobs.push(structuredClone(data,{transfer}));},
      reply(value){listeners.get('message')?.({data:value});},error(){listeners.get('error')?.({});}};
    workers.push(w);return w;
  }});return {owner,workers};
}
test('one active plus latest pending snapshot rejects stale completion and isolates inputs',async()=>{
  const {owner,workers}=harness();try{
    const input=request(),a=owner.request(input);input.packet.fill(NaN);input.frame.cameraPosition.fill(NaN);
    const b=owner.request(request()),c=owner.request(request());
    assert.equal((await b.promise).status,'superseded');assert.equal(workers.length,1);assert.equal(workers[0].jobs.length,1);
    assert.ok(Number.isFinite(workers[0].jobs[0].packet[0]));
    workers[0].reply(preparePackedReliefRequest(workers[0].jobs[0]));
    assert.equal((await a.promise).status,'superseded');assert.equal(owner.takeReady(),null);
    assert.equal(workers[0].jobs.length,2);
    workers[0].reply(preparePackedReliefRequest(workers[0].jobs[1]));
    assert.equal((await c.promise).status,'ready');assert.equal(owner.takeReady().generation,c.generation);
    assert.equal(owner.takeReady(),null);
  }finally{owner.dispose();}
});
test('invalidation and disposal prevent ready publication and settle every ticket',async()=>{
  const {owner,workers}=harness(),a=owner.request(request()),b=owner.request(request());
  owner.invalidate();assert.equal((await b.promise).status,'superseded');
  workers[0].reply(preparePackedReliefRequest(workers[0].jobs[0]));assert.equal((await a.promise).status,'superseded');
  const c=owner.request(request());owner.dispose();assert.equal((await c.promise).status,'disposed');
  assert.equal(workers[0].dead,1);assert.equal(owner.takeReady(),null);
  assert.throws(()=>owner.request(request()),/disposed/);owner.dispose();
});
test('protocol failure retires worker without retrying failed job; pending latest can proceed',async()=>{
  const {owner,workers}=harness();try{
    const a=owner.request(request()),b=owner.request(request());workers[0].reply({generation:999});
    assert.equal((await a.promise).status,'superseded');assert.equal(workers[0].dead,1);assert.equal(workers.length,2);
    workers[1].reply(preparePackedReliefRequest(workers[1].jobs[0]));assert.equal((await b.promise).status,'ready');
  }finally{owner.dispose();}
});
test('deadline terminates owned worker and settles without automatic retry',async()=>{
  const {owner,workers}=harness(10);try{
    const a=owner.request(request()),result=await a.promise;
    assert.equal(result.status,'failed');assert.equal(result.reason,'deadline');assert.equal(workers[0].dead,1);
    assert.equal(workers.length,1);assert.equal(owner.snapshot().active,null);
  }finally{owner.dispose();}
});
test('unaccepted preparation and worker errors never publish',async()=>{
  const {owner,workers}=harness();try{
    const a=owner.request(request());workers[0].reply({generation:a.generation,result:{status:'budget-exhausted'}});
    assert.equal((await a.promise).status,'rejected');assert.equal(owner.takeReady(),null);
    const b=owner.request(request());workers[0].error();assert.equal((await b.promise).status,'failed');
    assert.equal(owner.takeReady(),null);
  }finally{owner.dispose();}
});
test('packet admission and policy reject unsupported data',()=>{
  const {owner}=harness();try{
    for(const packet of [new Float32Array(),new Float32Array(new SharedArrayBuffer(96)),[]])
      assert.throws(()=>owner.request({...request(),packet}));
    assert.throws(()=>preparePackedReliefRequest({...request(),generation:1,policy:{surface:123}}));
  }finally{owner.dispose();}
});
test('actual module executes on a worker thread and transfers prepared geometry',async()=>{
  const url=new URL('../engine/world/packed-relief-preparation.mjs',import.meta.url).href;
  let worker;
  const owner=createPackedReliefPreparationOwner({createWorker(){
    worker=new Worker(new URL('data:text/javascript,'+encodeURIComponent(`
      import {parentPort} from 'node:worker_threads';
      import {preparePackedReliefRequest,packedReliefResultTransfers} from ${JSON.stringify(url)};
      parentPort.on('message',data=>{try{const reply=preparePackedReliefRequest(data);
        parentPort.postMessage(reply,packedReliefResultTransfers(reply));}
        catch(e){parentPort.postMessage({generation:data.generation,error:e.message});}});
    `)));
    const callbacks=new Map();return {
      addEventListener(k,f){const cb=k==='message'?data=>f({data}):f;callbacks.set(f,cb);worker.on(k,cb);},
      removeEventListener(k,f){worker.off(k,callbacks.get(f));},
      postMessage:(data,transfer)=>worker.postMessage(data,transfer),terminate:()=>{void worker.terminate();}
    };
  }});
  try{
    const input=request(),ticket=owner.request(input);assert.equal(input.packet.byteLength,96);
    assert.equal((await ticket.promise).status,'ready');const prepared=owner.takeReady();
    assert.ok(prepared.result.tile.mesh.positions instanceof Float64Array);
    assert.equal(prepared.result.runtimeAdmitted,false);assert.equal(prepared.result.gpuCertified,false);
    const root=n=>new URL('../docs/evidence/'+n+'/',import.meta.url);
    const e=loadRocketEvidence(root('composed-relief-controls-20261111'),[]);
    const p=loadRocketEvidence(root('atmosphere-query-samples-complete-20261111'),[]);
    const raw=p.blob(p.archive.cases.attribution.files['probe/global-relief.bin']);
    const packet=new Float32Array(Uint8Array.from(raw).buffer),d=packet[15];
    const frame=JSON.parse(e.blob(e.archive.cases.composed.files['probe/contexts.json']))[0];
    const lat=Math.atan2(packet[d+24],packet[d+25])*180/Math.PI,lon=Math.atan2(packet[d+16],packet[d+18])*180/Math.PI;
    const real=owner.request({packet,frame,latitude:[lat-.005,lat+.005],longitude:[lon-.005,lon+.005]});
    assert.equal((await real.promise).status,'ready');const result=owner.takeReady().result;
    assert.equal(result.tile.metadata.triangleCount,16974);assert.equal(result.totalSampleCalls,246359);
    assert.equal(result.validation.aboveTarget,0);assert.equal(result.runtimeAdmitted,false);
  }finally{owner.dispose();}
});
