import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createRigidMeshRetirement} from '../rhi/rigid-mesh-retirement.mjs';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
test('browser constructs retirement inside the idle guard lexical block',()=>{
  const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
  assert.match(source,/try\s*\{\s*\/\/[^\n]*\n\s*rigidMeshRetirement=window\.EngineRigidPro\.createRetirement\(\{device,textures:rigidTextures,\s*pending:rigidUploads,assertIdle:mutableRigidResources\}\);/);
  assert.doesNotMatch(source,/const rigidMeshRetirement=window/);
});
function fixture(){
  const fence=deferred(),textures=new Set(),pending=new Set(),calls={detach:0,release:0,destroy:0,fences:0};let idle=true;
  const device={queue:{onSubmittedWorkDone(){calls.fences++;return fence.promise;}}};
  const texture={destroy(){calls.destroy++;}},handle={};textures.add(texture);
  const owner={retire(h){assert.equal(h,handle);calls.detach++;return{release(){calls.release++;}};}};
  const retirement=createRigidMeshRetirement({device,textures,pending,assertIdle(){if(!idle)throw Error('active frame');}});
  retirement.track(handle,owner,texture);
  return{retirement,handle,fence,textures,pending,calls,setIdle(value){idle=value;},device};
}
test('detaches once while idle and waits for submitted users before destroying mesh and atlas',async()=>{
  const f=fixture(),job=f.retirement.release(f.handle);
  assert.equal(f.calls.detach,1);assert.equal(f.calls.release,0);assert.equal(f.calls.destroy,0);
  assert.equal(f.retirement.release(f.handle),job);assert.equal(f.pending.size,1);
  await Promise.resolve();assert.equal(f.calls.fences,1);assert.equal(f.textures.size,1);
  f.fence.resolve();assert.equal(await job,true);assert.equal(f.calls.release,1);assert.equal(f.calls.destroy,1);
  assert.equal(f.textures.size,0);assert.equal(f.pending.size,0);assert.equal(await f.retirement.release(f.handle),false);
});
test('failed fence retains every resource and explicit retry never detaches twice',async()=>{
  const f=fixture(),failure=Error('fence rejected'),job=f.retirement.release(f.handle);
  f.fence.reject(failure);await assert.rejects(job,error=>error===failure);
  assert.deepEqual([f.calls.detach,f.calls.release,f.calls.destroy,f.textures.size,f.pending.size],[1,0,0,1,0]);
  f.device.queue.onSubmittedWorkDone=async()=>{};
  assert.equal(await f.retirement.release(f.handle),true);
  assert.deepEqual([f.calls.detach,f.calls.release,f.calls.destroy],[1,1,1]);
});
test('active frames reject before detach/fence; foreign handles cannot retire resources',async()=>{
  const f=fixture();f.setIdle(false);assert.throws(()=>f.retirement.release(f.handle),/active frame/);
  assert.deepEqual([f.calls.detach,f.calls.fences,f.pending.size],[0,0,0]);
  f.setIdle(true);assert.equal(await f.retirement.release({}),false);
  assert.throws(()=>f.retirement.track(f.handle,{retire(){}},{destroy(){}}),/Owned/);
});
test('cross-realm real sets support isolated renderer hosts without accepting fake containers',()=>{
  const values=vm.runInNewContext('({textures:new Set(),pending:new Set()})');
  assert.doesNotThrow(()=>createRigidMeshRetirement({...values,device:{queue:{onSubmittedWorkDone(){}}},assertIdle(){}}));
  assert.throws(()=>createRigidMeshRetirement({textures:{has(){}},pending:new Set(),device:{queue:{onSubmittedWorkDone(){}}},assertIdle(){}}),/dependencies/);
});
