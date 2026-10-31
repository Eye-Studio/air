import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetMeshWorkerPort, createBrowserPlanetMeshResidency } from '../env/browser/planet-mesh-worker-port.mjs';
import { createSourceAlignedPlanetMesh } from '../engine/terrain/source-aligned-planet-mesh.mjs';

function request(generation='a') {
  return { generation,radius:6371000,positionErrorMeters:1,
    rectangle:{x0:0,y0:0,x1:2,y1:2},grid:{width:3,height:3,origin:[0,0],step:[.001,-.001],
      grid:'PixelIsPoint',horizontalCrs:4326,verticalCrs:3855,samples:new Float32Array(9).fill(10)} };
}
function harness() {
  const workers=[];
  const port=createPlanetMeshWorkerPort({createWorker:()=>{
    const listeners={},w={terminated:0,messages:[],addEventListener:(type,fn)=>(listeners[type]??=[]).push(fn),
      postMessage:(data,transfer)=>w.messages.push(structuredClone(data,{transfer})),terminate:()=>w.terminated++,
      emit:(type,data)=>{for(const fn of listeners[type]??[])fn(type==='message'?{data}:data);},
      finish:()=>{const {id,request}=w.messages.at(-1);w.emit('message',{id,mesh:createSourceAlignedPlanetMesh(request)});} };
    workers.push(w);return w;
  }});
  return {port,workers};
}
test('worker port is lazy, serial, transfers owned copy and reuses only one worker',async()=>{
  const {port,workers}=harness(),r=request();assert.equal(workers.length,0);
  const promise=port.cook(r);assert.equal(workers.length,1);
  assert.equal(r.grid.samples.byteLength,36,'caller is not detached');r.grid.samples.fill(999);
  assert.equal(workers[0].messages[0].request.grid.samples[0],10,'owned transfer snapshot');
  await assert.rejects(port.cook(request('b')),/already cooking/);
  workers[0].finish();const mesh=await promise;assert.equal(mesh.generation,'a');
  const second=port.cook(request('b'));workers[0].finish();assert.equal((await second).generation,'b');
  assert.equal(workers.length,1);port.dispose();port.dispose();assert.equal(workers[0].terminated,1);
  await assert.rejects(port.cook(request()),/disposed/);
});
test('abort drains actual work before settlement and stale ids cannot satisfy the next request',async()=>{
  const {port,workers}=harness(),controller=new AbortController();
  const pending=port.cook(request(),{signal:controller.signal});controller.abort();
  await assert.rejects(port.cook(request('b')),/already cooking/);
  workers[0].emit('message',{id:999,error:'wrong job'});
  workers[0].finish();await assert.rejects(pending,{name:'AbortError'});
  const next=port.cook(request('b'));workers[0].emit('message',{id:1,error:'old result'});
  workers[0].finish();assert.equal((await next).generation,'b');port.dispose();
  const early=harness(),abort=new AbortController();abort.abort();
  await assert.rejects(early.port.cook(request(),{signal:abort.signal}),{name:'AbortError'});assert.equal(early.workers.length,0);
});
test('worker failure terminates once, with no automatic recreation or silent generation substitution',async()=>{
  const {port,workers}=harness();const p=port.cook(request());
  workers[0].emit('error',{message:'crash'});await assert.rejects(p,/crash/);
  assert.equal(workers[0].terminated,1);assert.equal(workers.length,1);
  const q=port.cook(request('b'));assert.equal(workers.length,2);
  workers[0].emit('message',{id:2,error:'late dead worker'});
  workers[1].emit('message',{id:2,mesh:{generation:'a'}});await assert.rejects(q,/mismatch/);
  const d=port.cook(request('c'));port.dispose();await assert.rejects(d,/disposed/);
  assert.equal(workers[1].terminated,1);
});
test('oversized/shared source rejects before starting a worker',async()=>{
  const {port,workers}=harness(),r=request();r.grid.width=1026;
  await assert.rejects(port.cook(r),/bounded owned/);
  if(typeof SharedArrayBuffer!=='undefined'){
    const s=request();s.grid.samples=new Float32Array(new SharedArrayBuffer(36));
    await assert.rejects(port.cook(s),/bounded owned/);
  }
  assert.equal(workers.length,0);port.dispose();
});

test('browser facade closes a silent worker before awaiting shared-owner drain',async()=>{
  let terminated=0,created=0;
  const owner=createBrowserPlanetMeshResidency({createWorker:()=>{
    created++;return {addEventListener(){},postMessage(){},terminate(){terminated++;}};
  }});
  owner.request(request());await Promise.resolve();assert.equal(created,1);
  const closed=owner.dispose();assert.equal(terminated,1,'transport is stopped synchronously');
  await closed;await owner.dispose();assert.equal(terminated,1);assert.equal(owner.getStatus().state,'closed');
  assert.equal(owner.getReady(),null);assert.throws(()=>owner.request(request()),/closed/);
});
