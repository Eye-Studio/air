import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {buildPointZeroAngleSource} from '../shaders/webgpu/point-zero-angle-source.mjs';
import {pointCoordinateBoundsWgsl} from '../shaders/webgpu/point-coordinate-bounds.mjs';
import {f32IntervalCoreWgsl} from '../shaders/webgpu/f32-interval-core.mjs';
import {pointGpuBoundsFixture,checkPointGpuBounds} from './point-gpu-bounds-fixture.mjs';

export function pointGpuBoundsShader(canonical,selector,count){
  const window={};vm.runInNewContext(selector,{window});const range=window.EngineWgslModuleSelector.functionRange;
  const candidate=buildPointZeroAngleSource(canonical,range),structure=candidate.match(/struct PointHeightFrame \{[\s\S]*?\n\}/)?.[0];assert.ok(structure);
  return structure+'\n'+range(candidate,'pointHeightAngleFinite').text+'\n'+range(candidate,'pointHeightCoordinate').text+'\n'+f32IntervalCoreWgsl+'\n'+pointCoordinateBoundsWgsl+`
struct Case { frame:PointHeightFrame,ro:vec4f,rd:vec4f,times0:vec4f,times1:vec4f, }
struct Output { bound:vec4f,actual:array<vec4f,5>, }
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> outputs:array<Output>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${count}u){return;}let c=cases[gid.x];
  let b=airPointCoordinateBounds(c.frame,c.ro.xyz,c.rd.xyz,c.times1.yz);
  outputs[gid.x].bound=vec4f(b.x,b.y);
  let times=array<f32,5>(c.times0.x,c.times0.y,c.times0.z,c.times0.w,c.times1.x);
  for(var k=0u;k<5u;k++){
    let xy=pointHeightCoordinate(c.frame,c.ro.xyz+c.rd.xyz*times[k]);
    outputs[gid.x].actual[k]=vec4f(xy,times[k],1.0);
  }
}`;
}
async function run(dawn,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'}),sha=b=>createHash('sha256').update(b).digest('hex');
  const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const e=loadRocketEvidence(new URL('../docs/evidence/point-coordinate-envelope-20261111/',import.meta.url),[]);
  const canonical=p.blob(p.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString(),original=e.blob(e.archive.cases.point.files['probe/contexts.json']);
  const fixture=pointGpuBoundsFixture(JSON.parse(original)),selector=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),code=pointGpuBoundsShader(canonical,selector,fixture.rows.length);
  const report={passed:false,errors:[],resourcesDestroyed:0,canonicalSha256:sha(canonical),originalContextsSha256:sha(original),scope:'Actual GPU coordinate-bound computation and sampled scalar enclosure only; no grid/field/ray traversal, universal compiler proof, RHI or FPS acceptance'};
  for(const[n,v]of Object.entries({'shader.wgsl':code,'contexts.json':fixture.rows,'input.bin':fixture.input}))await save(n,v);
  const sources={};for(const path of ['shaders/webgpu/f32-interval-core.mjs','shaders/webgpu/point-coordinate-bounds.mjs','tools/point-gpu-bounds-fixture.mjs','tools/point-gpu-bounds-gpu.mjs'])sources[path]=(await readFile(new URL('../'+path,import.meta.url))).toString();await save('sources.json',sources);
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice(),owned=[],own=r=>(owned.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      const start=performance.now(),module=device.createShaderModule({code}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save('diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});report.prepareMs=performance.now()-start;
      const ib=own(device.createBuffer({size:fixture.input.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(ib,0,fixture.input);
      const size=fixture.rows.length*96,output=own(device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(output,0,new Uint32Array(size/4).fill(0x7fc00000));
      const rb=own(device.createBuffer({size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[ib,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(fixture.rows.length/64));pass.end();encoder.copyBufferToBuffer(output,0,rb,0,size);device.queue.submit([encoder.finish()]);
      await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save('actual.bin',actual);report.result=checkPointGpuBounds(fixture,actual);
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope)report.validationError=(await device.popErrorScope())?.message??null;for(const r of owned.reverse())r.destroy();report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const[dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
  if(child==='child')await run(resolve(dawn),resolve(out));
  else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
    for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}
}
