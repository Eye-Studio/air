import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
function fixture(){
  const window={};vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pipeline-cache.js',import.meta.url),'utf8'),{window});
  let finish,entered,pipelines=0;
  const ready=new Promise(resolve=>{entered=resolve;});
  const gate=new Promise(resolve=>{finish=resolve;});
  const device={lost:new Promise(()=>{}),createBindGroupLayout:x=>x,createPipelineLayout:x=>x,
    createShaderModule:()=>({getCompilationInfo:()=>{entered();return gate;}}),
    createComputePipelineAsync:async()=>{pipelines++;return {};}};
  const cache=window.EngineWebGPUPipelineCache.create();
  const request=guard=>cache.getCompute(device,{code:'shader',entryPoint:'main',bindGroups:[],assertOpen:guard});
  return {cache,device,request,ready,finish:()=>finish({messages:[]}),get pipelines(){return pipelines;}};
}
test('pending work survives first owner cancellation but not all-consumer cancellation',async()=>{
  for(const keep of [true,false]){
    const f=fixture();let open=true;
    const first=f.request(()=>{if(!open)throw Error('closed');});
    await f.ready;open=false;
    const second=f.request(()=>{if(!keep)throw Error('closed');});
    assert.equal(first,second);f.finish();
    if(keep){const p=await second;assert.equal(await f.request(),p);assert.equal(f.pipelines,1);}
    else{await assert.rejects(second,/closed/);assert.equal(f.pipelines,0);}
  }
});
test('unguarded consumer keeps work alive; retirement still overrides it',async()=>{
  const f=fixture(),first=f.request(()=>{throw Error('closed');});
  const second=f.request();assert.equal(first,second);await f.ready;
  f.cache.retire(f.device);f.finish();await assert.rejects(second,/retired/);assert.equal(f.pipelines,0);
});
test('guards are synchronous and late ready hits do not rerun compilation',async()=>{
  const f=fixture();assert.throws(()=>f.request(true),/Synchronous/);
  const bad=f.request(async()=>{throw Error('async');});await assert.rejects(bad,/Synchronous/);
  const good=f.request();await f.ready;f.finish();const p=await good;
  assert.equal(await f.request(),p);assert.equal(f.pipelines,1);
});
