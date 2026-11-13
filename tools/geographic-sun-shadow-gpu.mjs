import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildGeographicMeshQueryFixture} from './helpers/geographic-mesh-query-fixture.mjs';
import {bruteStaticMesh} from './static-mesh-query-gpu.mjs';
import {packRigidVertices} from '../rhi/rigid-surface-pass.mjs';
import {createStaticSunShadowFrame} from '../engine/render/static-sun-shadow-frame.mjs';
import {packStaticSunShadowReceiver} from '../engine/render/static-sun-shadow-receiver.mjs';
import {createStaticSunShadowPass} from '../rhi/static-sun-shadow-pass.mjs';
import {createCoveredStaticSunShadowLookupWGSL,staticSunShadowReceiverEntries} from '../shaders/webgpu/static-sun-shadow.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export async function run([dawn,out],{fixture:providedFixture=null,resolution=128,offsetMeters=5,sunDirection=null,rasterBias=null}={}){
  if(rasterBias!==null)assert.ok(Number.isInteger(rasterBias.constant)&&Number.isFinite(rasterBias.slope));
  await mkdir(out);
  const save=async(n,v)=>writeFile(join(out,n),typeof v==='string'?v:Buffer.isBuffer(v)?v:JSON.stringify(v,null,2));
  const fixture=providedFixture??await buildGeographicMeshQueryFixture(await readFile('assets/world/terrain/global/relief-10min.airdem'));
  assert.ok(Number.isFinite(offsetMeters)&&offsetMeters>0);
  const mesh=fixture.renderMeshes[0],sun=sunDirection??fixture.frame.axes[1],axes=[[1,0,0],[0,1,0],[0,0,1]];
  const bounds={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};
  for(let i=0;i<mesh.positions.length;i++){const k=i%3;bounds.min[k]=Math.min(bounds.min[k],mesh.positions[i]);bounds.max[k]=Math.max(bounds.max[k],mesh.positions[i]);}
  const frame=createStaticSunShadowFrame({bounds,axes,worldSun:sun,paddingMeters:16});assert.equal(frame.enabled,true);
  const points=[],rays=[],expected=[];
  for(let i=0;i<64;i++){
    const ray=fixture.rays[i],hit=bruteStaticMesh(fixture.packet,ray);assert.ok(hit?.t>0);
    for(const offset of [offsetMeters,-offsetMeters]){
      const p=Float32Array.from([0,1,2].map(k=>ray[k]+ray[k+4]*hit.t+sun[k]*offset));
      const probe=Float32Array.from([...p,.001,...sun,Math.max(1000,offsetMeters*4)]),truth=bruteStaticMesh(fixture.packet,probe);
      points.push(...p,1);rays.push(...probe);expected.push({name:(offset>0?'above-':'below-')+i,known:1,visibility:truth.t>0?0:1,triangle:truth.triangle});
    }
  }
  const outside=providedFixture?bounds.max.map((v,k)=>v+4*Math.max(1,v-bounds.min[k])):[1e4,1e4,1e4];
  points.push(...outside,1,...points.slice(0,3),0);
  expected.push({name:'outside-map',known:0,visibility:1},{name:'incomplete-domain',known:0,visibility:1});
  const positions=Float32Array.from(points);
  const source=createCoveredStaticSunShadowLookupWGSL()+`
struct Receiver {matrix:mat4x4f,inputToLocal:mat4x4f,params:vec4f,}
@group(0) @binding(0) var<uniform> receiver:Receiver;
@group(0) @binding(1) var map:texture_depth_2d;
@group(1) @binding(0) var<storage,read> positions:array<vec4f>;
@group(1) @binding(1) var<storage,read_write> result:array<vec2f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&positions)){return;}
 let p=positions[id.x];result[id.x]=coveredStaticSunShadowVisibility(map,receiver.matrix,p.xyz,0.0,p.w>0.5);
}`;
  await save('fixture.json',{metadata:fixture.metadata,bounds,sun,resolution,offsetMeters,rasterBias,frame:{...frame,matrix:Array.from(frame.matrix)},expected,
    packet:{nodeCount:fixture.packet.nodeCount,triangleOffset:fixture.packet.triangleOffset,triCount:fixture.packet.triCount},
    scope:'Entire local fixture mesh only. No planet-wide caster coverage or scalar-field equivalence.'});
  await save('positions.bin',Buffer.from(positions.buffer));await save('rays.bin',Buffer.from(Float32Array.from(rays).buffer));
  await save('packet.bin',Buffer.from(fixture.packet.data.buffer));await save('probe.wgsl',source);
  for(const p of ['tools/geographic-sun-shadow-gpu.mjs','tools/helpers/geographic-mesh-query-fixture.mjs',
    'rhi/rigid-surface-pass.mjs','rhi/static-sun-shadow-pass.mjs','shaders/webgpu/static-sun-shadow.mjs','engine/render/static-sun-shadow-frame.mjs'])
    await save('source-'+p.replaceAll('/','__'),await readFile(p));
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  return withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],errors=[];let shadow,pending=null,closing=false;
    const own=x=>(owned.push(x),x),buffer=(size,usage)=>own(device.createBuffer({size,usage}));
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    device.lost.then(i=>{if(!closing)errors.push(i.message);});
    const timer=setTimeout(()=>device.destroy(),30000);
    try{
      const shadowDevice=rasterBias===null?device:new Proxy(device,{get(target,key){
        if(key==='createRenderPipelineAsync')return descriptor=>target.createRenderPipelineAsync({...descriptor,
          depthStencil:{...descriptor.depthStencil,depthBias:rasterBias.constant,depthBiasSlopeScale:rasterBias.slope}});
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
      }});
      device.pushErrorScope('validation');shadow=await createStaticSunShadowPass(shadowDevice,{resolution});
      const packed=packRigidVertices(mesh),vertexBuffer=buffer(packed.vertices.byteLength,32|8),indexBuffer=buffer(packed.indices.byteLength,16|8);
      await save('vertices.bin',Buffer.from(packed.vertices.buffer,packed.vertices.byteOffset,packed.vertices.byteLength));
      await save('indices.bin',Buffer.from(packed.indices.buffer,packed.indices.byteOffset,packed.indices.byteLength));
      device.queue.writeBuffer(vertexBuffer,0,packed.vertices);device.queue.writeBuffer(indexBuffer,0,packed.indices);
      const layout=device.createBindGroupLayout({entries:staticSunShadowReceiverEntries(4)});
      const dataLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'read-only-storage'}},{binding:1,visibility:4,buffer:{type:'storage'}}]});
      const module=device.createShaderModule({code:source});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout,dataLayout]}),compute:{module,entryPoint:'main'}});
      const input=buffer(positions.byteLength,128|8);device.queue.writeBuffer(input,0,positions);
      const bytes=(expected.length+2)*8,output=buffer(bytes,128|8|4),read=buffer(bytes,1|8);
      device.queue.writeBuffer(output,0,new Float32Array(bytes/4).fill(-7));
      shadow.beginFrame();const encoder=device.createCommandEncoder();pending=encoder;
      const snapshot=shadow.encode(encoder,{geometry:{vertexBuffer,indexBuffer,indexCount:packed.indices.length},frame});
      const receiver=packStaticSunShadowReceiver({shadow:snapshot,axes,anchor:[0,0,0],inputOrigin:[0,0,0],biasMeters:0});
      await save('receiver.bin',Buffer.from(receiver.buffer));
      const uniform=buffer(144,64|8);device.queue.writeBuffer(uniform,0,receiver);
      const shadowGroup=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:uniform}},{binding:1,resource:snapshot.view}]});
      const dataGroup=device.createBindGroup({layout:dataLayout,entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:output}}]});
      const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,shadowGroup);pass.setBindGroup(1,dataGroup);
      pass.dispatchWorkgroups(Math.ceil(expected.length/64));pass.end();encoder.copyBufferToBuffer(output,0,read,0,bytes);
      device.queue.submit([encoder.finish()]);await shadow.afterSubmit(encoder);pending=null;
      await read.mapAsync(GPUMapMode.READ);let raw;try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
      await save('result.bin',raw);const records=expected.map((e,i)=>({...e,actual:[raw.readFloatLE(i*8),raw.readFloatLE(i*8+4)]}));
      const failures=records.filter(r=>r.actual[0]!==r.known||r.actual[1]!==r.visibility).map(r=>r.name);
      for(let i=expected.length*8;i<bytes;i+=4)if(raw.readFloatLE(i)!==-7)failures.push('tail-'+i);
      const validation=await device.popErrorScope();if(validation)errors.push(validation.message);
      const report={passed:failures.length===0&&errors.length===0,records,failures,errors,adapter:adapter.info.device,scope:'Real geographic local mesh shadow map versus CPU triangle rays, not complete planet/source coverage or performance'};
      await save('report.json',report);assert.equal(report.passed,true,JSON.stringify({failures,errors}));return report;
    }finally{if(pending)shadow?.discard(pending);try{await device.queue.onSubmittedWorkDone();await shadow?.dispose();}
      finally{closing=true;owned.reverse().forEach(r=>r.destroy());device.destroy();clearTimeout(timer);}}
  });
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv.slice(2)).then(r=>console.log(JSON.stringify({passed:r.passed,records:r.records.length,errors:r.errors}))).catch(e=>{console.error(e);process.exitCode=1;});
