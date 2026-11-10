import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {solarSourcePacket} from '../tests/helpers/solar-source-packet.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

async function run(dawn,destination) {
  const out=resolve(destination);await mkdir(out);const pins={};
  async function save(name,value) {
    const b=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)
      ?Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(out,name),b,{flag:'wx'});
    pins[name]={bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};
  }
  const h=await loadRayTransport('direct'),raw=h.ray,ray=h.manifest.createRuntimeRaySourceProvider(raw);
  const range=h.builder.functionRange;
  const common=`
struct Frame {atmosphereParams:vec4f,atmosphereColor:vec4f,sunDirIntensity:vec4f,camera:vec4f}
@group(0) @binding(0) var<uniform> u:Frame;
@group(0) @binding(1) var<storage,read_write> output:array<vec4f>;
const BODY_ATMOSPHERE_THICKNESS=100000.;const BODY_ATMOSPHERE_SCALE_HEIGHT=8500.;const SURFACE_RAY_BIAS=.01;
fn uCamPos()->vec3f{return vec3f(0.,6371000.+u.camera.x,0.);}
fn uBodyCenter()->vec3f{return vec3f(0.);}
fn uGravityBodyRadius()->f32{return 6371000.;}
fn uCameraHeight()->f32{return u.camera.x;}
fn heightAboveGravityBody(p:vec3f)->f32{return length(p)-6371000.;}
${range(raw.createRayIntersectionsWGSL(),'intersectGravityBodyShellRange').text}
fn intersectGravityBody(ro:vec3f,rd:vec3f)->f32{
  let t=intersectGravityBodyShellRange(ro,rd,6371000.);
  if(t.x>.01){return t.x;}if(t.y>.01){return t.y;}return -1.;
}
fn probeRay(i:u32)->vec3f{
  if(i==0u){return vec3f(0.,1.,0.);}
  if(i==1u){return normalize(vec3f(1.,.08,0.));}
  if(i==2u){return normalize(vec3f(1.,.5,0.));}
  return normalize(vec3f(0.,.5,1.));
}
${raw.createSolarUnitsWGSL()}
`;
  const skyHelpers=`
fn rotateY(d:vec3f,a:f32)->vec3f{return d;}fn uSkyRotation()->f32{return 0.;}
fn getStarField(d:vec3f)->vec3f{return vec3f(.1,.3,.7);}
fn sunVisibilityFromCamera(d:vec3f)->f32{return select(1.,0.,intersectGravityBody(uCamPos(),d)>.01);}
fn sunVisibilityFromScene(d:vec3f)->f32{return 1.;}
fn uAperture()->f32{return .001;}fn uGlowStrength()->f32{return .2;}
fn sunInCameraFrame(d:vec3f)->f32{return 1.;}
fn orbitalRingSkyGlow(d:vec3f,p:vec3f)->vec3f{return vec3f(0.);}
fn integrateClouds(d:vec3f,t:f32)->vec4f{return vec4f(0.);}
`;
  const scalar=common+skyHelpers+raw.createRayAtmosphereWGSL()+ray.createRaySkyWGSL()
    +raw.createAtmosphereResolvedSkyWGSL('resolvedSky',{stellarRadiometry:true})+`
@compute @workgroup_size(4) fn main(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=4u){return;}let rd=probeRay(i);
  let body=intersectGravityBody(uCamPos()+vec3f(0.,SURFACE_RAY_BIAS,0.),rd);
  let atmo=integrateAtmosphereSegment(rd,body,false);
  let sunDepth=opticalDepthToSun(uCamPos()+vec3f(0.,SURFACE_RAY_BIAS,0.),normalize(u.sunDirIntensity.xyz),
    6371000.+max(100000.*u.atmosphereColor.x,.1),8500.);
  output[i*3u]=atmo;output[i*3u+1u]=vec4f(getPrimarySkyColor(rd),1.);
  output[i*3u+2u]=vec4f(resolvedSky(rd,atmo,vec2f(body,sunDepth)),1.);
}`;
  const cooperative=common+raw.createAtmosphereQuadratureWGSL()+`
fn atmosphereCooperativeQueryCount()->u32{return 4u;}
fn atmosphereCooperativeGroupWidth()->u32{return 1u;}
fn atmosphereCooperativeQueryAt(i:u32)->vec4f{return vec4f(probeRay(i),-1.);}
fn atmosphereCooperativeStoreResult(i:u32,value:vec4f){output[i*3u]=value;}
`+raw.createAtmosphereCooperativeEntryWGSL();
  await save('scalar.wgsl',scalar);await save('cooperative.wgsl',cooperative);
  for(const path of ['rhi/webgpu-uniforms.js','shaders/webgpu/ray-atmosphere.js',
    'shaders/webgpu/ray-atmosphere-cooperative.js','shaders/webgpu/ray-sky.js',
    'shaders/webgpu/ray-header.js','tests/helpers/solar-source-packet.mjs','tools/solar-source-toggle-gpu.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const errors=[],results=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],own=x=>(owned.push(x),x);
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    let closing=false;const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    try {
      device.pushErrorScope('validation');await save('adapter.json',Object.fromEntries(
        ['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
      const frame=own(device.createBuffer({size:64,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
      const target=own(device.createBuffer({size:192,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));
      const read=own(device.createBuffer({size:192,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const pipelines={};
      for(const [name,code]of Object.entries({scalar,cooperative})) {
        const module=device.createShaderModule({code});
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,
          entryPoint:name==='scalar'?'main':'atmosphereCooperativeMain'}});
        pipelines[name]={pipeline,group:device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
          {binding:0,resource:{buffer:frame}},{binding:1,resource:{buffer:target}}]})};
      }
      for(const [scene,height,air]of [['ground',2,1],['orbit',200000,1],['vacuum',2,0]]) {
        const outputs={};
        for(const [variant,enableSun,sunIntensity,legacy]of [
          ['old-off',0,36,true],['off',0,36,false],['zero',1,0,false],['on',1,36,false],['old-on',1,36,true]]) {
          const {uniformData:packet}=solarSourcePacket({enableSun,sunIntensity,enableAtmosphere:air},{legacy});
          await save(`${scene}-${variant}-packet.bin`,packet);
          const compact=new Float32Array([...packet.slice(44,48),...packet.slice(48,52),...packet.slice(40,44),height,0,0,0]);
          await save(`${scene}-${variant}-frame.bin`,compact);device.queue.writeBuffer(frame,0,compact);
          for(const [name,{pipeline,group}]of Object.entries(pipelines)) {
            device.queue.writeBuffer(target,0,new Float32Array(48).fill(-123));
            const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
            pass.dispatchWorkgroups(1);pass.end();encoder.copyBufferToBuffer(target,0,read,0,192);device.queue.submit([encoder.finish()]);
            await read.mapAsync(GPUMapMode.READ);const data=Buffer.from(read.getMappedRange().slice(0));read.unmap();
            await save(`${scene}-${variant}-${name}.bin`,data);outputs[variant+'-'+name]=data;
          }
        }
        let oldOffDifference=0,extinctionWitnesses=0,solarWitnesses=0;
        for(const name of ['scalar','cooperative']) {
          assert.deepEqual(outputs['off-'+name],outputs['zero-'+name],'disabled source equals enabled zero power');
          assert.deepEqual(outputs['on-'+name],outputs['old-on-'+name],'enabled source unchanged');
        }
        for(let i=0;i<4;i++)for(let k=0;k<4;k++) {
          const offset=i*48+k*4,off=outputs['off-scalar'].readFloatLE(offset),on=outputs['on-scalar'].readFloatLE(offset);
          assert.ok(Number.isFinite(off)&&Number.isFinite(on));
          assert.ok(Math.abs(off-outputs['off-cooperative'].readFloatLE(offset))<2e-6,'real cooperative extinction agreement');
          assert.ok(Math.abs(on-outputs['on-cooperative'].readFloatLE(offset))<2e-6,'real cooperative scattering agreement');
          if(k===3){assert.equal(off,on);if(off>0)extinctionWitnesses++;}
          else {assert.equal(off,0);if(on>0)solarWitnesses++;}
        }
        for(let i=0;i<4;i++)for(let k=0;k<3;k++) {
          const offset=i*48+16+k*4,v=outputs['off-scalar'].readFloatLE(offset);
          assert.ok(Number.isFinite(v)&&v>0,'background survives source disable');
          oldOffDifference=Math.max(oldOffDifference,Math.abs(v-outputs['old-off-scalar'].readFloatLE(offset)));
          const alpha=outputs['off-scalar'].readFloatLE(i*48+12);
          const expected=[.1,.3,.7][k]*(1-alpha);
          assert.ok(Math.abs(v-expected)<1e-6,'disabled sky contains only extinguished background');
          assert.ok(Math.abs(v-outputs['off-scalar'].readFloatLE(offset+16))<2e-6,'resolved sky agrees');
        }
        assert.ok(oldOffDifference>.01,'legacy-off positive defect witness');
        if(scene==='ground'){assert.ok(extinctionWitnesses>0);assert.ok(solarWitnesses>0);}
        results.push({scene,oldOffDifference,extinctionWitnesses,solarWitnesses});
      }
      assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
    } finally {await device.queue.onSubmittedWorkDone();owned.reverse().forEach(x=>x.destroy());closing=true;device.destroy();await lost;}
  });
  await save('report.json',{passed:true,results,errors,pins,scope:'Actual browser packet -> scalar/resolved sky and cooperative atmosphere, controlled empty sphere and known colored background; NOT user image, real stellar catalog, native window, Metal or game FPS'});
  console.log(JSON.stringify(results));
}

const [dawn,destination,child]=process.argv.slice(2);
if(child==='child')await run(dawn,destination);
else {
  assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
    {deadlineMs:90000,onOutput(stream,data){logs[stream].push(data);}});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
