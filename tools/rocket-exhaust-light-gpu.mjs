import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {PNG} from 'pngjs';
import {rocketExhaustLights} from '../engine/effects/rocket-exhaust-lighting.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

// Isolated real line-integral GPU witness; not a full game or shadow acceptance.
const [dawn,out]=process.argv.slice(2),W=128,H=128;
await mkdir(out,{recursive:true});
const context={window:{}};
vm.runInNewContext(await readFile(new URL('../shaders/webgpu/ray-line-lights.js',import.meta.url),'utf8'),context);
const chunk=context.window.EngineShaderChunks.webgpuRay.createRayLineLightShadingWGSL(true);
function fn(name){const start=chunk.indexOf(`fn ${name}(`);assert.ok(start>=0);let i=chunk.indexOf('{',start),depth=1;
 for(i++;depth;i++){if(chunk[i]==='{')depth++;if(chunk[i]==='}')depth--;}return chunk.slice(start,i);}
const state=new Float64Array(20);state[0]=1;state[2]=6371025;state[8]=1;state[11]=5500000;state[13]=1;
const lights=rocketExhaustLights({snapshot:state,bodyRadius:6371000,nominalThrustN:5500000,
 attitude:{forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}},
 nozzles:[[0,-22.5,0],[3.5,-22.5,0],[-3.5,-22.5,0],[0,-22.5,3.5],[0,-22.5,-3.5]]});
const packed=new Float32Array(lights.flatMap(l=>[l.p0[0],l.p0[1]-6371000,l.p0[2],l.radius,
 l.p1[0],l.p1[1]-6371000,l.p1[2],l.emission,...l.color,0]));
const source=`
struct Settings { flags0:vec4f, };const u=Settings(vec4f(0.0));
fn sphereLineLightVisibilityAnalytic(p:vec3f,a:vec3f,b:vec3f)->f32{return 1.0;}
fn boxLineLightVisibilityAnalytic(p:vec3f,n:vec3f,a:vec3f,b:vec3f,r:f32)->f32{return 1.0;}
fn characterLineLightVisibilityAnalytic(p:vec3f,n:vec3f,a:vec3f,b:vec3f)->f32{return 1.0;}
fn lineLightSampleVisibility(p:vec3f,n:vec3f,q:vec3f)->f32{return 1.0;}
${fn('closestPointOnLineSegment')}
${fn('lineLightIrradiance')}
struct Lamp { p0:vec4f,p1:vec4f,color:vec4f, };
@group(0) @binding(0) var<storage,read> lamps:array<Lamp>;
@group(0) @binding(1) var<storage,read_write> output:array<vec4f>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=128u||id.y>=128u){return;}
 let p=vec3f((f32(id.x)+.5-64.0)*.5,0.0,(f32(id.y)+.5-64.0)*.5);
 var color=vec3f(0.0);
 for(var i=0u;i<arrayLength(&lamps);i++){
  let l=lamps[i];color+=vec3f(.4)*lineLightIrradiance(p,vec3f(0,1,0),l.p0.xyz,l.p1.xyz,l.color.rgb,l.p0.w,0.0)*l.p1.w;
 }
 output[id.y*128u+id.x]=vec4f(color,1.0);
}`;
await writeFile(join(out,'executed.wgsl'),source);await writeFile(join(out,'emitters.bin'),Buffer.from(packed.buffer));
const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
 const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
 const device=await adapter.requestDevice(),owned=[],errors=[];
 device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
 const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
 try{
  device.pushErrorScope('validation');const start=performance.now();
  const module=device.createShaderModule({code:source});
  const info=await module.getCompilationInfo();assert.deepEqual(info.messages.filter(m=>m.type==='error'),[]);
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
  const compileMs=performance.now()-start;
  const input=buffer(packed.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
  const output=buffer(W*H*16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
  const read=buffer(W*H*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:output}}]});
  async function sample(data){
   device.queue.writeBuffer(input,0,data);device.queue.writeBuffer(output,0,new Uint32Array(W*H*4).fill(0x7fc0a111));
   const e=device.createCommandEncoder(),pass=e.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(W/8,H/8);pass.end();
   e.copyBufferToBuffer(output,0,read,0,W*H*16);device.queue.submit([e.finish()]);await read.mapAsync(GPUMapMode.READ);
   const values=new Float32Array(read.getMappedRange().slice(0));read.unmap();assert.ok(values.every(Number.isFinite));return values;
  }
  const on=await sample(packed),offPacket=packed.slice();for(let i=7;i<offPacket.length;i+=12)offPacket[i]=0;
  const off=await sample(offPacket);let lit=0,max=0;
  const png=new PNG({width:W,height:H});
  for(let i=0;i<W*H;i++){assert.equal(off[i*4],0);assert.equal(off[i*4+1],0);assert.equal(off[i*4+2],0);
   if(on[i*4]>.001)lit++;max=Math.max(max,on[i*4]);assert.equal(on[i*4+3],1);
   for(let k=0;k<3;k++)png.data[i*4+k]=Math.round(255*Math.pow(on[i*4+k]/(1+on[i*4+k]),1/2.2));png.data[i*4+3]=255;}
  await writeFile(join(out,'ground-on.bin'),Buffer.from(on.buffer));await writeFile(join(out,'ground-off.bin'),Buffer.from(off.buffer));
  await writeFile(join(out,'ground-on.png'),PNG.sync.write(png));
  let maxError=0;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const p=[(x+.5-64)*.5,0,(y+.5-64)*.5],expected=[0,0,0];
   for(let i=0;i<packed.length;i+=12){
    const a=Array.from(packed.slice(i,i+3)),b=Array.from(packed.slice(i+4,i+7)),ba=b.map((v,k)=>v-a[k]),len=Math.hypot(...ba),axis=ba.map(v=>v/len);
    const ap=a.map((v,k)=>v-p[k]),x0=ap.reduce((s,v,k)=>s+v*axis[k],0),x1=x0+len;
    const d=Math.max(Math.hypot(...ap.map((v,k)=>v-axis[k]*x0)),packed[i+3]);
    const fraction=Math.max(0,Math.min(1,-x0/len)),closest=a.map((v,k)=>v+ba[k]*fraction-p[k]),dist=Math.hypot(...closest);
    const ndotl=Math.max(0,closest[1]/dist),integral=(Math.atan(x1/d)-Math.atan(x0/d))/d;
    const weight=dist<.04?0:Math.min(2*packed[i+3]*ndotl*integral/Math.PI,1);
    for(let k=0;k<3;k++)expected[k]+=.4*weight*packed[i+8+k]*packed[i+7];
   }
   for(let k=0;k<3;k++)maxError=Math.max(maxError,Math.abs(expected[k]-on[(y*W+x)*4+k]));
  }
  assert.ok(maxError<1e-5,`line integral error ${maxError}`);
  assert.ok(lit>0&&max>.01,JSON.stringify({lit,max}));assert.ok(on[(64*W+64)*4]>on[0]*10);
  assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
  return {scope:'isolated actual line irradiance; no game/shadow/FPS acceptance',adapter:adapter.info,compileMs,emitters:lights.length,litPixels:lit,maxRed:max,maxError,errors};
 }finally{await device.queue.onSubmittedWorkDone();for(const b of owned)b.destroy();device.destroy();await device.lost;}
});
await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
