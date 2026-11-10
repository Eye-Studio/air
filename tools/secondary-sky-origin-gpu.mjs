import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {useSecondarySkyOrigins} from '../shaders/webgpu/secondary-sky-origin.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

async function run(dawn,destination){
  const out=resolve(destination);await mkdir(out);const pins={};
  const save=async(name,value)=>{
    const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)
      ?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(out,name),bytes,{flag:'wx'});
    pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  };
  const h=await loadRayTransport('specular'),raw=h.ray,ray=h.manifest.createRuntimeRaySourceProvider(raw),range=h.builder.functionRange;
  const header=raw.createRayHeaderWGSL(32),intersections=raw.createRayIntersectionsWGSL();
  const common=`
struct Frame { atmosphereParams:vec4f, atmosphereColor:vec4f, sunDirIntensity:vec4f,
 camera:vec4f, flags:vec4f, origin:vec4f }
@group(0) @binding(0) var<uniform> u:Frame;
@group(0) @binding(1) var<storage,read_write> result:array<vec4f>;
const BODY_ATMOSPHERE_THICKNESS=100000.0;
const BODY_ATMOSPHERE_SCALE_HEIGHT=8500.0;
const SURFACE_RAY_BIAS=2.0;
fn uCamPos()->vec3f{return u.camera.xyz;}
fn uBodyCenter()->vec3f{return vec3f(0.0);}
fn uGravityBodyRadius()->f32{return 6371000.0;}
fn uCameraHeight()->f32{return u.camera.y-6371000.0;}
fn heightAboveGravityBody(p:vec3f)->f32{return length(p)-6371000.0;}
fn uSkyRotation()->f32{return 0.0;}
fn uAperture()->f32{return .1;}
fn uGlowStrength()->f32{return 0.0;}
fn sunInCameraFrame(d:vec3f)->f32{return u.flags.y;}
fn orbitalRingSkyGlow(d:vec3f,p:vec3f)->vec3f{return vec3f(0.0);}
fn integrateClouds(d:vec3f,t:f32)->vec4f{return vec4f(0.0);}
fn sphereCount()->i32{return 0;}
fn boxCount()->i32{return i32(u.flags.x);}
${header.match(/struct Sphere \{[^]*?\n\};/)[0]}
${header.match(/struct BoxPrim \{[^]*?\n\};/)[0]}
var<private> spheres:array<Sphere,1>;
var<private> boxes:array<BoxPrim,1>;
fn intersectGravityBody(ro:vec3f,rd:vec3f)->f32{
 let t=intersectGravityBodyShellRange(ro,rd,uGravityBodyRadius());
 if(t.x>0.01){return t.x;}if(t.y>0.01){return t.y;}return -1.0;
}
`;
  const stars=ray.createRayStarsWGSL();
  const sky=common+raw.createSolarUnitsWGSL()+range(intersections,'intersectGravityBodyShellRange').text
    +range(intersections,'intersectBoxDistance').text+stars.replace(range(stars,'sunInCameraFrame').text,'')
    +raw.createRayAtmosphereWGSL()+ray.createRaySkyWGSL()
    +'\nfn probeSecondary(ro:vec3f, rd:vec3f)->vec3f { return getSkyColor(rd); }\n';
  const corrected=useSecondarySkyOrigins(sky,range);
  const entry=`
@compute @workgroup_size(8,8) fn probeMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=64u||id.y>=32u){return;}
 boxes[0].centerHalfX=vec4f(0.0,6371010.0,0.0,5.0);
 boxes[0].axisXHalfY=vec4f(1.0,0.0,0.0,1.0);
 boxes[0].axisYHalfZ=vec4f(0.0,1.0,0.0,5.0);
 boxes[0].axisZReflectivity=vec4f(0.0,0.0,1.0,0.0);
 let lon=(f32(id.x)+.5)/64.0*6.28318530718-3.14159265359;
 let lat=(f32(id.y)+.5)/32.0*1.5+.02;
 var rd=vec3f(cos(lon)*cos(lat),sin(lat),sin(lon)*cos(lat));
 if(u.flags.z>0.5){rd=vec3f(0.0,1.0,0.0);}
 result[id.y*64u+id.x]=vec4f(probeSecondary(u.origin.xyz,rd),1.0);
}
`;
  const sources={camera:sky+entry,origin:corrected+entry};
  for(const [name,code]of Object.entries(sources))await save(name+'.wgsl',code);
  for(const path of ['shaders/webgpu/secondary-sky-origin.mjs','tools/secondary-sky-origin-gpu.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const cases=[
    {name:'ground-from-orbit',origin:[0,6371002,0],camera:[0,6571000,0],sun:[0,1,0],flags:[0,0,0,0]},
    {name:'orbit-from-ground',origin:[0,6571000,0],camera:[0,6371002,0],sun:[0,1,0],flags:[0,0,0,0]},
    {name:'origin-clear-camera-boxed',origin:[20,6371002,0],camera:[0,6371002,0],sun:[0,1,0],flags:[1,0,1,0]},
    {name:'lens-glare-excluded',origin:[0,6371002,0],camera:[0,6371002,0],sun:[0,1,0],flags:[0,1,1,0]},
    {name:'vacuum-lens-glare-excluded',origin:[0,6371002,0],camera:[0,6371002,0],sun:[0,1,0],flags:[0,1,1,0],air:0},
  ];
  await save('cases.json',cases);
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const errors=[],results=[],compiles=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],own=value=>(owned.push(value),value);let closing=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    try{
      device.pushErrorScope('validation');
      const frame=own(device.createBuffer({size:96,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
      const output=own(device.createBuffer({size:64*32*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC}));
      const read=own(device.createBuffer({size:output.size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform'}},
        {binding:1,visibility:4,buffer:{type:'storage'}}]});
      const group=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:frame}},{binding:1,resource:{buffer:output}}]});
      const pipelines={};
      for(const [name,code]of Object.entries(sources)){
        const module=device.createShaderModule({code}),start=performance.now();
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        pipelines[name]=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
          compute:{module,entryPoint:'probeMain'}});compiles.push({name,ms:performance.now()-start});
      }
      const capture=async(name,values)=>{
        device.queue.writeBuffer(frame,0,values);const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
        pass.setPipeline(pipelines[name]);pass.setBindGroup(0,group);pass.dispatchWorkgroups(8,4);pass.end();
        encoder.copyBufferToBuffer(output,0,read,0,output.size);device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();return bytes;
      };
      for(const c of cases){
        const values=new Float32Array([1,.00465,c.air??1,1,1,0,0,0,...c.sun,36,...c.camera,0,...c.flags,...c.origin,0]);
        const reference=values.slice();reference.set(c.origin,12);reference[17]=0;
        await save(c.name+'-frame.bin',values);await save(c.name+'-reference-frame.bin',reference);
        const old=await capture('camera',values),actual=await capture('origin',values),expected=await capture('camera',reference);
        for(const [name,bytes]of Object.entries({old,actual,expected}))await save(c.name+'-'+name+'.bin',bytes);
        let maxRelative=0,changed=0;
        for(let i=0;i<actual.length;i+=4){
          const a=actual.readFloatLE(i),b=expected.readFloatLE(i);assert.ok(Number.isFinite(a)&&Number.isFinite(b));
          maxRelative=Math.max(maxRelative,Math.abs(a-b)/Math.max(1,Math.abs(b)));
          if(actual.readUInt32LE(i)!==old.readUInt32LE(i))changed++;
        }
        assert.deepEqual(actual,expected,'Origin path must match relocated camera reference exactly');assert.ok(changed>0,c.name);
        results.push({name:c.name,maxRelative,changed});
      }
      assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
    }finally{await device.queue.onSubmittedWorkDone();owned.reverse().forEach(x=>x.destroy());closing=true;device.destroy();await lost;}
  });
  await save('report.json',{passed:true,results,errors,compiles,pins,
    scope:'Spherical atmosphere and real box/Sun query origin proof; no terrain, water weighting, complete-frame cost or runtime admission'});
  console.log(JSON.stringify({results,errors,compiles}));
}
const [dawn,destination,child]=process.argv.slice(2);
if(child==='child')await run(dawn,destination);
else{
  assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
    {deadlineMs:90000,onOutput(stream,data){logs[stream].push(data);}});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
