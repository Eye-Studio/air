import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createPrimarySkyViewOwner} from '../rhi/primary-sky-view-owner.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

async function run(dawn,out){
  await mkdir(out);const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  const errors=[],snapshots=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),resources=[];let closing=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const lost=device.lost.then(info=>{if(!closing)errors.push(info.message);});
    const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});resources.push(b);return b;};
    const bgl=entries=>device.createBindGroupLayout({entries});
    const empty=bgl([]),inputLayout=bgl([{binding:0,visibility:4,buffer:{type:'uniform'}}]);
    const storageLayout=bgl([{binding:0,visibility:4,buffer:{type:'storage',minBindingSize:16}}]);
    const uniformLayout=bgl([{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:16}}]);
    const outputLayout=bgl([{binding:0,visibility:4,buffer:{type:'storage'}}]);
    const emptyGroup=device.createBindGroup({layout:empty,entries:[]});
    const producerCode=`@group(0) @binding(0) var<uniform> input:vec4f;
@group(3) @binding(0) var<storage,read_write> state:vec4f;
@compute @workgroup_size(1) fn main(){state=input;}`;
    const consumerCode=`@group(1) @binding(0) var<storage,read_write> output:array<vec4f>;
@group(3) @binding(0) var<uniform> state:vec4f;
@compute @workgroup_size(1) fn main(){output[0]=state;}`;
    const pipeline=async(code,layouts)=>device.createComputePipelineAsync({
      layout:device.createPipelineLayout({bindGroupLayouts:layouts}),
      compute:{module:device.createShaderModule({code}),entryPoint:'main'}});
    device.pushErrorScope('validation');let owner;
    try{
      const producer=await pipeline(producerCode,[inputLayout,empty,empty,storageLayout]);
      const consumer=await pipeline(consumerCode,[empty,outputLayout,empty,uniformLayout]);
      owner=createPrimarySkyViewOwner({device,storageLayout,uniformLayout,
        emptyGroups:[emptyGroup,emptyGroup],maxViews:2});
      const inputs=[0,1].map(()=>buffer(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST));
      const groups=inputs.map(b=>device.createBindGroup({layout:inputLayout,entries:[{binding:0,resource:{buffer:b}}]}));
      const outputs=[0,1].map(()=>buffer(32,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST));
      const reads=[0,1].map(()=>buffer(32,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST));
      const views=[{},{}],source={};
      for(let frame=0;frame<2;frame++){
        owner.beginFrame({});const encoder=device.createCommandEncoder();
        assert.throws(()=>owner.acquire({encoder,slot:0,viewToken:views[0],sourceToken:source}));
        for(let slot=0;slot<2;slot++){
          const value=new Float32Array([frame+1,slot+2,frame*10+slot,.25]);
          device.queue.writeBuffer(inputs[slot],0,value);
          device.queue.writeBuffer(outputs[slot],0,new Uint32Array(8).fill(0xdeadbeef));
          owner.prepare(encoder,{slot,viewToken:views[slot],sourceToken:source,pipeline:producer,sceneGroup:groups[slot]});
          const state=owner.acquire({encoder,slot,viewToken:views[slot],sourceToken:source});
          const pass=encoder.beginComputePass();pass.setPipeline(consumer);
          pass.setBindGroup(0,emptyGroup);pass.setBindGroup(2,emptyGroup);pass.setBindGroup(3,state);
          pass.setBindGroup(1,device.createBindGroup({layout:outputLayout,entries:[{binding:0,resource:{buffer:outputs[slot]}}]}));
          pass.dispatchWorkgroups(1);pass.end();
          encoder.copyBufferToBuffer(outputs[slot],0,reads[slot],0,32);
        }
        device.queue.submit([encoder.finish()]);owner.submitted();
        for(let slot=0;slot<2;slot++){
          await reads[slot].mapAsync(GPUMapMode.READ);
          const bytes=Buffer.from(reads[slot].getMappedRange().slice(0));reads[slot].unmap();
          const actual=Array.from({length:4},(_,i)=>bytes.readFloatLE(i*4));
          assert.deepEqual(actual,[frame+1,slot+2,frame*10+slot,.25]);
          for(let i=16;i<32;i+=4)assert.equal(bytes.readUInt32LE(i),0xdeadbeef);
          snapshots.push({frame,slot,actual});
        }
      }
      await owner.dispose();owner=null;
      assert.equal(await device.popErrorScope(),null);
    }finally{
      if(owner)await owner.dispose();await device.queue.onSubmittedWorkDone();
      for(const b of resources)b.destroy();closing=true;device.destroy();await lost;
    }
  });
  assert.deepEqual(errors,[]);
  await writeFile(join(out,'report.json'),JSON.stringify({passed:true,errors,snapshots,
    scope:'Synthetic GPU storage/uniform lifecycle only, not optical image or performance acceptance'},null,2));
}
const[dawn,destination,child]=process.argv.slice(2);assert.ok(dawn&&destination);
if(child==='child')await run(resolve(dawn),resolve(destination));
else{
  const out=resolve(destination),logs={stdout:[],stderr:[]};await mkdir(out);
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
    {deadlineMs:30000,onOutput(name,bytes){logs[name].push(bytes);}});
  for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));
  console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
