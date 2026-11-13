import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
async function setup() {
  const fences=[],textures=[];let copyError=null;
  const device={
    createSampler:()=>({}),
    createTexture(desc){const t={...desc,destroyed:false,createView:()=>({}),destroy(){this.destroyed=true;}};textures.push(t);return t;},
    createShaderModule:()=>({}),createBindGroupLayout:()=>({}),createPipelineLayout:()=>({}),
    createRenderPipelineAsync:async()=>({}),createBindGroup:()=>({}),
    createCommandEncoder:()=>({beginRenderPass:()=>({setPipeline(){},setBindGroup(){},setViewport(){},draw(){},end(){}}),finish:()=>({})}),
    queue:{writeTexture(){},copyExternalImageToTexture(){if(copyError)throw copyError;},submit(){},
      onSubmittedWorkDone(){const d=deferred();fences.push(d);return d.promise;}},
  };
  const scope=vm.createContext({window:{EngineShaderChunks:{webgpuMipmap:{createMipmapWGSL:()=>''}}},
    GPUTextureUsage:{TEXTURE_BINDING:1,COPY_DST:2,RENDER_ATTACHMENT:4},GPUShaderStage:{FRAGMENT:2},
    setTimeout,clearTimeout,console});
  vm.runInContext(readFileSync(new URL('../rhi/webgpu-textures.js',import.meta.url),'utf8'),scope);
  const owner=await scope.window.EngineWebGPUTextures.createWebGPUSceneTextures(device,{surfaceImagery:true});
  return {owner,fences,textures,setCopyError:e=>{copyError=e;}};
}
const sample=()=>({kind:'satellite-imagery',image:{width:1024,height:1024},bounds:{latMin:0,latMax:1,lonMin:0,lonMax:1}});
async function waitFence(f,index=0){for(let i=0;i<20&&f.fences.length<=index;i++)await Promise.resolve();assert.ok(f.fences[index]);return f.fences[index];}

test('initial placeholders, clears and disposal expose stable frozen identities',async()=>{
  const f=await setup(),a=f.owner.getResourceIdentity();assert.ok(Object.isFrozen(a));
  assert.equal(f.owner.getResourceIdentity(),a);assert.equal(a.generation,0);
  const clear=f.owner.updateSurfaceImagery(null);assert.equal(f.owner.getResourceIdentity().generation,1);await clear;
  const b=f.owner.getResourceIdentity();assert.notEqual(a,b);assert.equal(f.owner.getResourceIdentity(),b);
  f.owner.dispose();assert.equal(f.owner.getResourceIdentity(),null);assert.ok(f.textures.every(t=>t.destroyed));
  await assert.rejects(f.owner.updateSurfaceImagery(null),/disposed/);assert.equal(f.owner.getResourceIdentity(),null);
});

test('invalid arguments and copy failure remain unready until successful clear',async()=>{
  const f=await setup();try{
    for(const [bad,copyFailure] of [[{...sample(),image:{width:1,height:1}},false],[sample(),true]]){
      if(copyFailure)f.setCopyError(Error('copy failed'));
      await assert.rejects(f.owner.updateSurfaceImagery(bad));assert.equal(f.owner.getResourceIdentity(),null);
      f.setCopyError(null);await f.owner.updateSurfaceImagery();assert.ok(f.owner.getResourceIdentity());
    }
  }finally{f.owner.dispose();}
});

test('pending mip work hides identity until completed',async()=>{
  const f=await setup();try{
    const job=f.owner.updateSurfaceImagery(sample());assert.equal(f.owner.getResourceIdentity(),null);
    const fence=await waitFence(f);assert.equal(f.owner.getResourceIdentity(),null);
    fence.resolve();await job;const id=f.owner.getResourceIdentity();assert.ok(id);assert.equal(id.generation,1);
    assert.deepEqual(Array.from(f.owner.terrainTileUniform),[1,0,1,0]);
  }finally{f.owner.dispose();}
});

test('latest clear cannot expose identity while superseded writer remains pending',async()=>{
  const f=await setup();try{
    const job=f.owner.updateSurfaceImagery(sample());const rejection=assert.rejects(job,/superseded/);
    const fence=await waitFence(f);await f.owner.updateSurfaceImagery(null);
    assert.equal(f.owner.getResourceIdentity(),null);fence.resolve();await rejection;
    assert.equal(f.owner.getResourceIdentity().generation,2);
    assert.deepEqual(Array.from(f.owner.terrainTileUniform),[0,0,0,0]);
  }finally{f.owner.dispose();}
});

test('latest success waits for all writers; old completion cannot republish stale bounds',async()=>{
  const f=await setup();try{
    const old=f.owner.updateSurfaceImagery(sample()),oldRejected=assert.rejects(old,/superseded/);
    const first=await waitFence(f);
    const value=sample();value.bounds.latMax=2;
    const latest=f.owner.updateSurfaceImagery(value),second=await waitFence(f,1);
    second.resolve();await latest;assert.equal(f.owner.getResourceIdentity(),null);
    first.resolve();await oldRejected;assert.equal(f.owner.getResourceIdentity().generation,2);
    assert.deepEqual(Array.from(f.owner.terrainTileUniform),[2,0,1,0]);
  }finally{f.owner.dispose();}
});

test('mip failure and disposal during pending update never publish ready identity',async()=>{
  for(const dispose of [false,true]){
    const f=await setup();
    const job=f.owner.updateSurfaceImagery(sample()),rejected=assert.rejects(job);
    const fence=await waitFence(f);
    if(dispose){f.owner.dispose();fence.resolve();}else fence.reject(Error('fence failed'));
    await rejected;assert.equal(f.owner.getResourceIdentity(),null);
    if(!dispose){await f.owner.updateSurfaceImagery(null);assert.ok(f.owner.getResourceIdentity());f.owner.dispose();}
  }
});
