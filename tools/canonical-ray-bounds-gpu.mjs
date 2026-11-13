import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {canonicalShellInterval} from '../engine/world/canonical-shell-interval.mjs';
import {canonicalVirtualRayIntervals} from '../engine/world/canonical-virtual-ray-interval.mjs';
import {geographicBoxContained} from '../engine/world/geographic-box-containment.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
const [dawn,out]=process.argv.slice(2);await mkdir(out);
const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v,null,2));
const archive=async n=>unzipSync(await readFile(new URL('../docs/evidence/'+n+'/gpu.zip',import.meta.url)));
const original=await archive('solar-ablation-observed-20261113'),observed=await archive('solar-history-observed-view-20261113');
const exact=await archive('solar-exact-frame-20261113'),uniforms=Buffer.from(exact['uniforms.bin']);
const prior=Buffer.from(exact['enabled-output.bin']),metadata=JSON.parse(Buffer.from(exact['exact-frame.json']));
const count=175,stride=96,queries=Buffer.alloc((count+1)*stride,0xde);
for(let i=0;i<count;i++)prior.copy(queries,i*stride,i*64,i*64+16);
const entry=`
struct QaRayBounds{position:vec4f,origin:vec4f,shell:vec4f,start:vec4f,end:vec4f,direction:vec4f,}
@group(1) @binding(0) var<storage,read_write> qaRayBounds:array<QaRayBounds>;
@compute @workgroup_size(64) fn qaBounds(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=175u){return;}
 let pos=qaRayBounds[gid.x].position.xyz;
 let up=normalize(pos-uBodyCenter());let rd=normalize(u.sunDirIntensity.xyz);
 let ro=pos+up*SURFACE_RAY_BIAS;
 let shell=intersectGravityBodyShellRange(ro,rd,uGravityBodyRadius()+globalRelief[5]);
 let t0=max(0.0,shell.x);let t1=shell.y;
 let cameraUp=normalize(uCamPos()-uBodyCenter());
 let start=cameraUp*(uGravityBodyRadius()+uCameraHeight())+((ro+rd*t0)-uCamPos());
 let end=cameraUp*(uGravityBodyRadius()+uCameraHeight())+((ro+rd*t1)-uCamPos());
 qaRayBounds[gid.x].origin=vec4f(ro,1.0);
 qaRayBounds[gid.x].shell=vec4f(shell,t0,t1);
 qaRayBounds[gid.x].start=vec4f(start,1.0);qaRayBounds[gid.x].end=vec4f(end,1.0);
 qaRayBounds[gid.x].direction=vec4f(rd,1.0);
}`;
const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const source=Buffer.from(original['ablation-canonical.wgsl']).toString();
const code=selector.selectStageModuleSource(source+entry,'qaBounds');
await save('probe.wgsl',code);await save('uniforms.bin',uniforms);await save('input.bin',queries);
const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
 const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
 const device=await adapter.requestDevice(),owned=[],errors=[];let closing=false;
 device.addEventListener('uncapturederror',e=>errors.push(e.error.message));device.lost.then(i=>{if(!closing)errors.push(i.message);});
 const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
 try{
  device.pushErrorScope('validation');const module=device.createShaderModule({code});
  assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaBounds'}});
  const scene=buffer(496,64|8),field=buffer(observed['global-relief.bin'].length,128|8),input=buffer(queries.length,128|8|4),read=buffer(queries.length,1|8);
  for(const [b,data]of [[scene,uniforms],[field,observed['global-relief.bin']],[input,queries]])device.queue.writeBuffer(b,0,data);
  const binding=(binding,buffer)=>({binding,resource:{buffer}});
  const groups=[device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[binding(0,scene),binding(18,field)]}),
   device.createBindGroup({layout:pipeline.getBindGroupLayout(1),entries:[binding(0,input)]})];
  const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);groups.forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(3);pass.end();
  encoder.copyBufferToBuffer(input,0,read,0,queries.length);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();await read.mapAsync(1);
  const raw=Buffer.from(new Uint8Array(read.getMappedRange()));read.unmap();await save('output.bin',raw);
  const u=i=>uniforms.readFloatLE(i*4),rows=[],maximumHeight=Buffer.from(observed['global-relief.bin']).readFloatLE(20);
  for(let i=0;i<count;i++){
   const o=i*stride;assert.deepEqual(raw.subarray(o,o+16),queries.subarray(o,o+16));
   const v=offset=>[0,1,2].map(k=>raw.readFloatLE(o+offset+k*4));
   const frame={cameraPosition:[u(4),u(5),u(6)],bodyCenter:[u(56),u(57),u(58)],bodyRadius:u(89),cameraHeight:u(59),
    maximumHeight,origin:v(16),direction:v(80)};
   const shell=canonicalShellInterval(frame);assert.equal(shell.status,'bounded');
   const actual=[raw.readFloatLE(o+32),raw.readFloatLE(o+36)];
   assert.ok(actual[0]>=shell.entry.min&&actual[0]<=shell.entry.max);assert.ok(actual[1]>=shell.exit.min&&actual[1]<=shell.exit.max);
   const volume=canonicalVirtualRayIntervals({...frame,t0:shell.t0,t1:shell.t1});
   for(const point of [v(48),v(64)])point.forEach((value,k)=>assert.ok(value>=volume[k].min&&value<=volume[k].max));
   rows.push({index:i,shell,volume,contained:geographicBoxContained({...metadata.domain,min:volume.map(v=>v.min),max:volume.map(v=>v.max)}).contained});
  }
  assert.deepEqual(raw.subarray(count*stride),queries.subarray(count*stride));
  assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
  await save('result.json',{rows,errors,sourceCoverageCertified:false,gpuCertified:false,scope:'Captured GPU optical origins and endpoint comparisons under coordinate primitive model; no continuous source/FPS acceptance'});
 }finally{closing=true;owned.forEach(b=>b.destroy());device.destroy();}
});
