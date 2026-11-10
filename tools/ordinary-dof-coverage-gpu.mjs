import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

export async function createDofCoverageSources(){
  const h=await loadRayTransport('direct'),range=h.builder.functionRange;
  const dof=h.ray.createRayFinishDofWGSL(),tone=h.ray.createRayFinishToneWGSL();
  const context={window:{}};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/blit.js',import.meta.url),'utf8'),context);
  const blit=context.window.EngineShaderChunks.webgpuBlit.createBlitWGSL();
  const gather=range(dof,'proGatherSample').text;
  assert.equal(gather.split('  if (weight <= 0.0) { return vec4f(0.0); }\n').length,2);
  const before=gather.replace('  if (weight <= 0.0) { return vec4f(0.0); }\n','')
    .replace('  let sampleFx = proOutputRadiance(sp);\n','')
    .replace('  let sampleDepth =', '  let sampleFx = proOutputRadiance(sp);\n  let sampleDepth =');
  const prefix=`
struct Frame {flags1:vec4f,flags2:vec4f,controls:vec4f,radiance:vec4f}
struct Hit {t:f32}
@group(0) @binding(0) var<uniform> u:Frame;
@group(0) @binding(1) var<storage,read_write> output:array<vec4f>;
var<private> fetches:u32;
fn uEyeOffsetX()->f32{return 0.0;}
fn uResolution()->vec2f{return vec2f(32.0);}
fn uAperture()->f32{return 0.001;}
fn proDepthAt(pixel:vec2i)->f32{return u.controls.y;}
fn proCocPixels(depth:f32,pixel:vec2i)->f32{return u.controls.x;}
fn proOutputRadiance(pixel:vec2i)->vec3f{fetches++;if(all(pixel==vec2i(16))){return vec3f(2.0);}return u.radiance.xyz;}
fn lensFlare(uv:vec2f,f:vec3f,r:vec3f,a:vec3f,s:f32)->vec3f{return vec3f(0.0);}
fn emissiveMinPixelGlow(uv:vec2f,f:vec3f,r:vec3f,a:vec3f,s:f32,h:Hit)->vec3f{return vec3f(0.0);}
`;
  const common=['proClampPixel','proScreenDofColor'].map(name=>range(dof,name).text).join('\n')+'\n'
    +range(tone,'finishOptics').text+'\n'+['presentationRadiance','displayTransfer'].map(name=>range(blit,name).text).join('\n');
  const entry=`
@compute @workgroup_size(1) fn probeMain(){
 var hit:Hit;hit.t=1000000.0;
 let color=proScreenDofColor(vec2i(16),vec2f(0.0),vec2f(.7,.4),vec2u(32),hit);
 let finished=finishOptics(color,vec2f(0.0),vec3f(0,0,1),vec3f(1,0,0),vec3f(0,1,0),1.0,hit);
 output[0]=vec4f(color,f32(fetches));
 output[1]=vec4f(displayTransfer(presentationRadiance(finished)),1.0);
}
`;
  return {before:prefix+before+'\n'+common+entry,after:prefix+gather+'\n'+common+entry,gather,beforeGather:before};
}

async function run(dawn,destination){
  const out=resolve(destination);await mkdir(out);const pins={};
  const save=async(name,input)=>{
    const bytes=typeof input==='string'?Buffer.from(input):ArrayBuffer.isView(input)
      ?Buffer.from(input.buffer,input.byteOffset,input.byteLength):Buffer.from(JSON.stringify(input,null,2));
    await writeFile(join(out,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};
  };
  const sources=await createDofCoverageSources();
  for(const name of ['before','after'])await save(name+'.wgsl',sources[name]);
  await save('before-gather.wgsl',sources.beforeGather);await save('after-gather.wgsl',sources.gather);
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const errors=[],results=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),resources=[],own=x=>(resources.push(x),x);let closing=false;
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    try{
      device.pushErrorScope('validation');
      const frame=own(device.createBuffer({size:64,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
      const output=own(device.createBuffer({size:32,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));
      const readback=own(device.createBuffer({size:32,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform'}},{binding:1,visibility:4,buffer:{type:'storage'}}]});
      const group=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:frame}},{binding:1,resource:{buffer:output}}]});
      const pipelines={};
      for(const name of ['before','after']){
        const module=device.createShaderModule({code:sources[name]});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        pipelines[name]=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module,entryPoint:'probeMain'}});
      }
      for(const method of [1,2,3])for(const rejected of [false,true])for(const infinite of [false,true]){
        const name=`method${method}-${rejected?'rejected':'admitted'}-${infinite?'infinite':'finite'}`;
        const values=new Float32Array([0,0,0,method,0,1,0,0,8,rejected?.25:1000000,0,0,
          infinite?Infinity:432,infinite?Infinity:432,infinite?Infinity:432,0]);
        await save(name+'-frame.bin',values);device.queue.writeBuffer(frame,0,values);const outputs={};
        for(const variant of ['before','after']){
          device.queue.writeBuffer(output,0,new Uint32Array(8).fill(0x7fc00000));
          const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipelines[variant]);pass.setBindGroup(0,group);
          pass.dispatchWorkgroups(1);pass.end();encoder.copyBufferToBuffer(output,0,readback,0,32);device.queue.submit([encoder.finish()]);
          await readback.mapAsync(GPUMapMode.READ);outputs[variant]=Buffer.from(readback.getMappedRange().slice(0));readback.unmap();
          await save(name+'-'+variant+'.bin',outputs[variant]);
        }
        const at=(variant,i)=>outputs[variant].readFloatLE(i*4),oldFetch=method===1?4:method===2?2:17;
        assert.equal(at('before',3),oldFetch);assert.equal(at('after',3),rejected?1:oldFetch);
        if(!infinite||!rejected)assert.ok(outputs.before.subarray(0,12).equals(outputs.after.subarray(0,12)));
        if(rejected){assert.equal(at('after',0),2);if(infinite){assert.ok(Number.isNaN(at('before',0)));assert.equal(at('before',4),0);}}
        for(let i=4;i<8;i++)assert.ok(Number.isFinite(at('after',i))&&at('after',i)>0);
        results.push({name,method,rejected,infinite,beforeFetches:oldFetch,afterFetches:at('after',3),
          beforeBlack:at('before',4)===0,afterBlack:at('after',4)===0});
      }
      assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
    }finally{await device.queue.onSubmittedWorkDone();resources.reverse().forEach(x=>x.destroy());closing=true;device.destroy();await lost;}
  });
  await save('report.json',{passed:true,results,errors,pins,scope:'Actual ordinary DOF gather/three branches/finish with controlled depth, CoC and radiance getters; NOT user scene or whole-frame performance'});
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [dawn,destination,child]=process.argv.slice(2);
  if(child==='child')await run(dawn,destination);
  else{
    assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
      {deadlineMs:90000,onOutput(stream,data){logs[stream].push(data);}});
    for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
    await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));
    if(owner.passed){const report=JSON.parse(await readFile(join(out,'probe/report.json'))),files={'owner.json':Buffer.from(JSON.stringify(owner)),
      'probe/report.json':Buffer.from(JSON.stringify(report))};
      for(const name of Object.keys(report.pins))files['probe/'+name]=await readFile(join(out,'probe',name));
      await writeFile(join(out,'gpu.zip'),Buffer.from(zipSync(files,{level:9})),{flag:'wx'});}
    console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}
