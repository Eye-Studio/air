import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {loadHeadlessRhiHost} from './helpers/headless-rhi-host.mjs';
import {assembleBodyQueryModule} from '../shaders/webgpu/body-query-stage.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const width=512,rows=20,firstRow=156,count=width*rows;
async function run(dawn,destination){
  const input=resolve('.air-agents/rocket-primary-parent-paired-20261111/probe'),out=resolve(destination);
  await mkdir(out);const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  const records=JSON.parse(await readFile(join(input,'primary-paired-module-records.json'))).filter(x=>x.trace);
  assert.equal(records.length,2);assert.deepEqual(records.map(x=>x.primaryParentDirectionalBounds),[false,true]);
  const sources=await Promise.all(records.map(async r=>{const b=await readFile(join(input,'primary-paired-module-'+r.sha256+'.wgsl'));assert.equal(sha(b),r.sha256);return b.toString();}));
  const settings=JSON.parse(await readFile(join(input,'input-settings.json'))),pair=JSON.parse(await readFile(join(input,'primary-paired.json')));
  const view=pair.cohorts[0].states.find(s=>s.name==='horizon').view;
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const host=await loadHeadlessRhiHost({gpu:{requestAdapter:async()=>{throw Error('No RHI device acquisition');},getPreferredCanvasFormat:()=> 'rgba8unorm'},
    sourceRoot:resolve('.air-agents/rocket-primary-parent-candidate-20261111'),globals:api.globals});
  const frame={...settings.frame,sphereCount:0,boxCount:0,lineLightCount:0},uniforms=new Float32Array(128);
  host.window.EngineWebGPUUniforms.writeWebGPUUniforms({device:{queue:{writeBuffer(){}}},uniformData:uniforms,
    viewCameraBasis:v=>({forward:v.camForward,right:v.camRight,up:v.camUp}),frame,view,buffer:null,terrainTileUniform:[0,0,0,0]});
  assert.ok(uniforms.every(Number.isFinite),'Finite repacked production uniforms');
  const relief=await readFile(join(input,'global-relief.bin'));
  const contracts=host.window.EngineWebGPUProPipelines.getProResourceContracts(),selector=host.window.EngineWgslModuleSelector;
  const groups=[{entries:contracts.sceneLayout},{entries:contracts.layouts.primary},{entries:[]}];
  const rootInstrument=(source,reference=false)=>{
    const range=selector.functionRange(source,'intersectGlobalReliefDistance');
    assert.equal(range.text.split('  let stepLimit = 1024;').length,2);
    const loop='  for (var i = 0; i < stepLimit; i = i + 1) {';assert.equal(range.text.split(loop).length,2);
    let body=range.text.replace(loop,loop+'\n    auditRootIterations += 1.0;');
    if(reference)body=body.replace('  let stepLimit = 1024;','  let stepLimit = 32768;');
    return 'var<private> auditRootIterations:f32=0.0;\n'+source.slice(0,range.start)+body+source.slice(range.end);
  };
  const bufferLayout=(binding,type)=>({binding,visibility:4,buffer:{type,minBindingSize:32}});
  const producerEntry=`
@group(3) @binding(0) var<storage,read_write> auditRays:array<vec4f>;
@compute @workgroup_size(64) fn auditCameraMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${count}u){return;}
  let pixel=vec2i(i32(gid.x%512u),i32(gid.x/512u)+${firstRow});
  let rd=proCameraRay(proScreenUv(pixel,vec2u(512u,320u)),vec2f(0.0),0.0);
  auditRays[2u*gid.x]=vec4f(uCamPos(),0.01);
  auditRays[2u*gid.x+1u]=vec4f(rd,1.0e12);
}`;
  const queryEntry=`
@group(3) @binding(0) var<storage,read> auditRays:array<vec4f>;
@group(3) @binding(1) var<storage,read_write> auditResults:array<vec4f>;
@compute @workgroup_size(64) fn auditRootMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${count}u){return;}
  let o=auditRays[2u*gid.x];let d=auditRays[2u*gid.x+1u];
  let t=intersectGlobalReliefDistance(o.xyz,d.xyz,o.w,d.w);
  var field=vec4f(t,0.0,0.0,0.0);var normal=vec4f(0.0);
  if(t>0.0){
    let epsilon=max(0.05,abs(t)*1e-6)*16.0;
    field=vec4f(t,globalReliefField(o.xyz+d.xyz*t),
      globalReliefField(o.xyz+d.xyz*(t-epsilon)),globalReliefField(o.xyz+d.xyz*(t+epsilon)));
    normal=vec4f(globalReliefNormal(o.xyz+d.xyz*t),0.0);
  }
  normal.w=auditRootIterations;
  auditResults[2u*gid.x]=field;auditResults[2u*gid.x+1u]=normal;
}`;
  const programs=[assembleBodyQueryModule(sources[0],selector,groups,producerEntry,'auditCameraMain',[bufferLayout(0,'storage')]),
    ...[rootInstrument(sources[0]),rootInstrument(sources[1]),rootInstrument(sources[0],true)]
      .map(s=>assembleBodyQueryModule(s,selector,groups,queryEntry,'auditRootMain',[bufferLayout(0,'read-only-storage'),bufferLayout(1,'storage')]))];
  await save('metadata.json',{width,rows,firstRow,count,view,sourceRecords:records,reliefSha256:sha(relief),referenceLimit:32768,
    scope:'Actual saved production root functions; identical GPU-generated rays. Uniforms repacked from captured JSON, not captured UBO bytes. Terrain roots only, no full-scene closest-hit or FPS proof.'});
  await save('uniforms.bin',Buffer.from(uniforms.buffer));await save('relief.bin',relief);
  await save('source-provenance.json',host.provenance);
  await save('source-audit-tool.mjs',await readFile(fileURLToPath(import.meta.url)));
  const errors=[],outputs=[],compiles=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[];let closing=false,scoped=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    device.lost.then(i=>{if(!closing||i.reason!=='destroyed')errors.push(i.message);});
    const own=o=>(owned.push(o),o),storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
    const buffer=(value,usage)=>{const b=own(device.createBuffer({size:typeof value==='number'?value:value.byteLength,usage}));if(typeof value!=='number')device.queue.writeBuffer(b,0,value);return b;};
    try{
      device.pushErrorScope('validation');scoped=true;
      const ubo=buffer(uniforms,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),field=buffer(relief,storage);
      const rays=buffer(count*32,storage),results=buffer(new Float32Array(count*8).fill(NaN),storage),read=buffer(count*32,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const resources=new Map([['0:0',ubo],['0:18',field],['3:0',rays],['3:1',results]]);
      for(const [i,p]of programs.entries()){
        await save('program-'+i+'.wgsl',p.code);await save('program-'+i+'-layouts.json',p.bindGroups);
        const layouts=p.bindGroups.map(d=>device.createBindGroupLayout(d));
        const bindings=p.bindGroups.map((d,g)=>device.createBindGroup({layout:layouts[g],entries:d.entries.map(e=>{
          const b=resources.get(g+':'+e.binding);assert.ok(b&&e.buffer,'Only captured buffer dependencies allowed');return{binding:e.binding,resource:{buffer:b}};
        })}));
        const start=performance.now(),module=device.createShaderModule({code:p.code});
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:p.entryPoint}});
        compiles.push({program:i,ms:performance.now()-start});
        if(i>0)device.queue.writeBuffer(results,0,new Float32Array(count*8).fill(NaN));
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);
        bindings.forEach((b,g)=>pass.setBindGroup(g,b));pass.dispatchWorkgroups(Math.ceil(count/64));pass.end();
        encoder.copyBufferToBuffer(i===0?rays:results,0,read,0,count*32);device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();
        const floats=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);assert.ok(floats.every(Number.isFinite),'No stale/poison/nonfinite readback');
        await save(i===0?'rays.bin':i===1?'baseline.bin':i===2?'candidate.bin':'reference32768.bin',bytes);outputs.push(bytes);
      }
      assert.equal(await device.popErrorScope(),null);scoped=false;await device.queue.onSubmittedWorkDone();assert.deepEqual(errors,[]);
    }finally{
      if(scoped){const e=await device.popErrorScope();if(e)errors.push(e.message);}for(const o of owned.reverse())o.destroy();closing=true;device.destroy();
    }
  });
  await save('report.json',{passed:true,count,errors,compiles,outputHashes:outputs.map(sha)});
  console.log(JSON.stringify({passed:true,count,compiles,errors}));
}
if(process.argv[2]==='--child')await run(process.argv[3],process.argv[4]);
else{
  assert.equal(process.argv.length,4,'Supply Dawn module and new output folder');
  const destination=resolve(process.argv[3]);await mkdir(destination);
  const logs={stdout:[],stderr:[]};
  const result=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),'--child',resolve(process.argv[2]),join(destination,'probe')],
    {deadlineMs:180000,onOutput(name,data){logs[name].push(data);}});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(destination,name+'.log'),Buffer.concat(parts));
  await writeFile(join(destination,'owner.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
}
