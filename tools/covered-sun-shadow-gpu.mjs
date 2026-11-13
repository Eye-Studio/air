import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createCoveredStaticSunShadowLookupWGSL} from '../shaders/webgpu/static-sun-shadow.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export async function run([dawn,out]){
  await mkdir(out);
  const cases=[
    ['front-left',[-.25,0,.125,0],1,[1,1]],
    ['behind-left',[-.25,0,.375,0],1,[1,0]],
    ['front-right',[.25,0,.375,0],1,[1,1]],
    ['behind-right',[.25,0,.75,0],1,[1,0]],
    ['pcf-boundary',[0,0,.375,0],1,[1,.5]],
    ['left-border',[-1,0,.3,0],1,[0,1]],
    ['right-border',[1,0,.3,0],1,[0,1]],
    ['top-border',[0,1,.3,0],1,[0,1]],
    ['bottom-border',[0,-1,.3,0],1,[0,1]],
    ['outside',[2,0,.3,0],1,[0,1]],
    ['before-near',[0,0,-.1,0],1,[0,1]],
    ['beyond-far',[0,0,1.1,0],1,[0,1]],
    ['incomplete',[0,0,.3,0],0,[0,1]],
    ['negative-bias',[0,0,.3,-1],1,[0,1]],
    ['nan-bias',[0,0,.3,NaN],1,[0,1]],
    ['nan-position',[NaN,0,.3,0],1,[0,1]],
  ];
  const input=Float32Array.from(cases.flatMap(([,p,complete])=>[...p,complete,0,0,0]));
  const source=createCoveredStaticSunShadowLookupWGSL()+`
struct Input {point:vec4f,params:vec4f,}
@group(0) @binding(0) var map:texture_depth_2d;
@group(0) @binding(1) var<storage,read> inputs:array<Input>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec2f>;
@compute @workgroup_size(8) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=${cases.length}u){return;}
 let i=inputs[id.x];
 let matrix=mat4x4f(vec4f(1,0,0,0),vec4f(0,1,0,0),vec4f(0,0,1,0),vec4f(0,0,0,1));
 outputs[id.x]=coveredStaticSunShadowVisibility(map,matrix,i.point.xyz,i.point.w,i.params.x>0.5);
}`;
  await writeFile(join(out,'probe.wgsl'),source);
  await writeFile(join(out,'source.mjs'),await readFile(new URL('../shaders/webgpu/static-sun-shadow.mjs',import.meta.url)));
  await writeFile(join(out,'input.bin'),Buffer.from(input.buffer));
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  return withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});
    assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),resources=[],errors=[];let closing=false;
    const own=x=>(resources.push(x),x);
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    device.lost.then(i=>{if(!closing)errors.push('device lost: '+i.message);});
    const timer=setTimeout(()=>device.destroy(),30000);
    try{
      device.pushErrorScope('validation');
      const map=own(device.createTexture({size:[4,4],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}));
      const vertex=device.createShaderModule({code:`@vertex fn main(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));return vec4f(p[i],0.25,1);}`});
      const depthPipeline=await device.createRenderPipelineAsync({layout:'auto',vertex:{module:vertex,entryPoint:'main'},
        primitive:{topology:'triangle-list',cullMode:'none'},depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'always'}});
      const module=device.createShaderModule({code:source});
      const info=await module.getCompilationInfo();assert.deepEqual(info.messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
      const buffer=(size,usage)=>own(device.createBuffer({size,usage}));
      const inputs=buffer(input.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(inputs,0,input);
      const sentinel=new Float32Array((cases.length+2)*2).fill(-7);
      const output=buffer(sentinel.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
      device.queue.writeBuffer(output,0,sentinel);
      const read=buffer(sentinel.byteLength,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
        {binding:0,resource:map.createView()},{binding:1,resource:{buffer:inputs}},{binding:2,resource:{buffer:output}}]});
      const encoder=device.createCommandEncoder();
      const depth=encoder.beginRenderPass({colorAttachments:[],depthStencilAttachment:{view:map.createView(),depthLoadOp:'clear',depthStoreOp:'store',depthClearValue:.5}});
      depth.setPipeline(depthPipeline);depth.setViewport(0,0,2,4,0,1);depth.draw(3);depth.end();
      const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(3);pass.end();
      encoder.copyBufferToBuffer(output,0,read,0,sentinel.byteLength);device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      let raw;try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
      await device.queue.onSubmittedWorkDone();const validation=await device.popErrorScope();if(validation)errors.push(validation.message);
      assert.deepEqual(errors,[]);
      const values=new Float32Array(raw.buffer,raw.byteOffset,raw.byteLength/4);
      const records=cases.map(([name,, ,expected],i)=>{const actual=Array.from(values.slice(i*2,i*2+2));assert.deepEqual(actual,expected,name);return{name,expected,actual};});
      assert.ok(Array.from(values.slice(cases.length*2)).every(x=>x===-7));
      await writeFile(join(out,'output.bin'),raw);
      const report={passed:true,adapter:adapter.info.device,records,errors,tailPreserved:true,scope:'Lookup fixture only, not full terrain caster coverage or atmospheric cost'};
      await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));return report;
    }finally{
      try{await device.queue.onSubmittedWorkDone();}finally{closing=true;for(const r of resources.reverse())r.destroy();device.destroy();clearTimeout(timer);}
    }
  });
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
