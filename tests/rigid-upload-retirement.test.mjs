import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRigidMeshRetirement} from '../rhi/rigid-mesh-retirement.mjs';

function fixture(failAt, refuseFence){
  const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
  const start=source.indexOf('      uploadRigidMesh('),end=source.indexOf('      drawRigidSurfaces(',start);
  assert.ok(start>0&&end>start);
  const failure=Error('asset upload failed'),fenceFailure=Error('queue fence rejected');
  const calls={fences:0,destroyed:0,closed:0,detached:0,released:0},texture={createView(){return{};},destroy(){calls.destroyed++;}};
  const owner={upload(){if(failAt==='upload')throw failure;return{};},dispose(){},
    retire(){calls.detached++;return{release(){calls.released++;}};}};
  const context={rigidPreparation:null,primaryMeshPreparation:null,primaryPlanetMeshPreparation:null,
    rigidPass:null,primaryMeshPass:null,primaryPlanetMeshPass:null,primaryMeshOwners:new WeakMap(),
    rigidTextures:new Set(),rigidUploads:new Set(),rigidLifetime:new AbortController(),
    disposed:false,primaryPlanetRayPlaneDepth:false,staticSunShadows:false,cascadedSunShadows:false,limitBitmapForTexture(){},mutableRigidResources(){},
    onStage(_label,work){return work();},
    device:{createSampler(){return{};},queue:{async onSubmittedWorkDone(){calls.fences++;if(refuseFence)throw fenceFailure;}}},
    window:{EngineRigidPro:{async create(){return owner;},async createPrimary(){return owner;}},
      EngineWebGPUTextures:{async loadBitmap(){return{close(){calls.closed++;}};},
        createMipmappedTexture(){return{texture};},async generateMipChains(){if(failAt==='mips')throw failure;}}}};
  context.rigidMeshRetirement=createRigidMeshRetirement({device:context.device,textures:context.rigidTextures,
    pending:context.rigidUploads,assertIdle:()=>context.mutableRigidResources()});
  vm.createContext(context);vm.runInContext(`globalThis.rhi={${source.slice(start,end)}};`,context);
  return{context,calls,texture,failure,fenceFailure};
}

for(const kind of ['static','planet'])test(`${kind} successful primary handle has explicit fenced RHI retirement`,async()=>{
  const f=fixture(undefined,false),handle=await f.context.rhi.uploadRigidMesh({},
    {colorURL:'assets/qa.png',primaryMaterial:kind!=='late',planetMaterial:kind==='planet'});
  assert.equal(f.context.rigidTextures.size,1);
  const job=f.context.rhi.releasePrimaryMesh(handle);
  assert.equal(f.calls.detached,1);assert.equal(f.calls.destroyed,0);
  assert.equal(f.context.primaryMeshOwners.has(handle),false);
  assert.equal(await job,true);assert.equal(f.calls.fences,1);
  assert.deepEqual([f.calls.released,f.calls.destroyed,f.context.rigidTextures.size],[1,1,0]);
  assert.equal(await f.context.rhi.releasePrimaryMesh(handle),false);
});

test('non-primary meshes remain RHI-owned because shadow/grass can retain borrowed resources',async()=>{
  const f=fixture(undefined,false),handle=await f.context.rhi.uploadRigidMesh({},{colorURL:'assets/qa.png'});
  assert.equal(await f.context.rhi.releasePrimaryMesh(handle),false);
  assert.deepEqual([f.calls.detached,f.calls.released,f.calls.destroyed],[0,0,0]);
  assert.equal(f.context.rigidTextures.size,1);
});

for(const kind of ['late','static','planet'])for(const failAt of ['mips','upload'])for(const refused of [false,true]){
  test(`${kind} ${failAt} failure ${refused?'retains texture after rejected fence':'retires texture after successful fence'}`,async()=>{
    const f=fixture(failAt,refused),job=f.context.rhi.uploadRigidMesh({},
      {colorURL:'assets/qa.png',primaryMaterial:kind!=='late',planetMaterial:kind==='planet'});
    await assert.rejects(job,error=>refused
      ?error.name==='AggregateError'&&error.errors[0]===f.failure&&error.errors[1]===f.fenceFailure
      :error===f.failure);
    assert.equal(f.calls.fences,1);assert.equal(f.calls.closed,1);
    assert.equal(f.calls.destroyed,refused?0:1);
    assert.equal(f.context.rigidTextures.has(f.texture),refused);
    assert.equal(f.context.rigidUploads.size,0);
  });
}
