import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PNG} from 'pngjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const [dawn,destination,mode] = process.argv.slice(2),out = resolve(destination);
assert.ok(mode===undefined||mode==='sun-detail','Unknown stellar probe mode');
const sunDetail=mode==='sun-detail';
await mkdir(out);
const pins = {},save = async (name,value) => {
  const bytes = typeof value === 'string' ? Buffer.from(value) : ArrayBuffer.isView(value)
    ? Buffer.from(value.buffer,value.byteOffset,value.byteLength) : Buffer.from(JSON.stringify(value,null,2));
  await writeFile(join(out,name),bytes,{flag:'wx'});
  pins[name] = {bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
};
const h = await loadRayTransport('direct'),raw = h.ray,current = h.manifest.createRuntimeRaySourceProvider(raw);
const range = h.builder.functionRange,W = 256,H = 128,N = W*H;
const common = `
struct Frame { atmosphereParams:vec4f, atmosphereColor:vec4f, sunDirIntensity:vec4f,
  camera:vec4f, flags:vec4f }
@group(0) @binding(0) var<uniform> u:Frame;
@group(0) @binding(1) var<storage,read_write> result:array<vec4f>;
const SURFACE_RAY_BIAS = 0.01;
const BODY_ATMOSPHERE_THICKNESS = 100000.0;
const BODY_ATMOSPHERE_SCALE_HEIGHT = 8500.0;
fn uCamPos()->vec3f{return vec3f(0.0,6371000.0+u.camera.x,0.0);}
fn uBodyCenter()->vec3f{return vec3f(0.0);}
fn uGravityBodyRadius()->f32{return 6371000.0;}
fn uCameraHeight()->f32{return u.camera.x;}
fn heightAboveGravityBody(p:vec3f)->f32{return length(p)-6371000.0;}
fn uSkyRotation()->f32{return 0.0;}
fn uAperture()->f32{return ${sunDetail?'0.001':'0.1'};}
fn uGlowStrength()->f32{return ${sunDetail?'0.2':'0.0'};}
fn sunInCameraFrame(d:vec3f)->f32{return ${sunDetail?'1.0':'0.0'};}
fn orbitalRingSkyGlow(d:vec3f,p:vec3f)->vec3f{return vec3f(0.0);}
fn integrateClouds(d:vec3f,t:f32)->vec4f{return vec4f(0.0);}
fn intersectGravityBody(ro:vec3f,rd:vec3f)->f32 {
  let t=intersectGravityBodyShellRange(ro,rd,uGravityBodyRadius());
  if(t.x>0.01){return t.x;} if(t.y>0.01){return t.y;} return -1.0;
}
fn sunVisibilityFromCamera(d:vec3f)->f32 {
  return select(1.0,0.0,intersectGravityBody(uCamPos(),d)>0.0);
}
fn sunVisibilityFromScene(d:vec3f)->f32{return 1.0-u.flags.x;}
`;
const shell = range(raw.createRayIntersectionsWGSL(),'intersectGravityBodyShellRange').text;
const display = range(raw.createRayFinishToneWGSL(),'displayTransfer').text;
const entry = `
@compute @workgroup_size(8,8) fn stellarMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.x>=256u||gid.y>=128u){return;}
  let index=gid.y*256u+gid.x;
${sunDetail?`  let sun=normalize(u.sunDirIntensity.xyz);
  let east=normalize(cross(sun,vec3f(0.0,0.0,1.0)));
  let up=cross(east,sun);
  let offset=(vec2f(gid.xy)+vec2f(.5)-vec2f(128.0,64.0))/128.0*.025;
  let rd=normalize(sun+east*offset.x+up*offset.y);`:`  let lon=(f32(gid.x)+0.5)/256.0*6.28318530718-3.14159265359;
  let lat=(f32(gid.y)+0.5)/128.0*1.50+0.02;
  let rd=vec3f(cos(lon)*cos(lat),sin(lat),sin(lon)*cos(lat));`}
  let sky=getPrimarySkyColor(rd);
  let stars=getStarField(rd);
  result[index*3u]=vec4f(sky,1.0);
  result[index*3u+1u]=vec4f(stars,1.0);
  result[index*3u+2u]=vec4f(displayTransfer(sky*u.camera.y),1.0);
}
`;
const sources = {};
for(const [name,provider] of [['legacy',raw],['current',current],['noStars',current]]) {
  const full = provider.createRayStarsWGSL();
  let stars = ['starHash','rotateY','getStarField'].map(fn=>range(full,fn).text).join('\n');
  if(name!=='legacy') stars=full.slice(0,full.indexOf('fn starHash('))+stars;
  if(name==='noStars')stars=stars.replace(range(stars,'getStarField').text,'fn getStarField(rd:vec3f)->vec3f{return vec3f(0.0);}');
  sources[name]=common+raw.createSolarUnitsWGSL()+shell+stars+raw.createRayAtmosphereWGSL()+provider.createRaySkyWGSL()+display+entry;
  await save(name+'.wgsl',sources[name]);
}
const resolved = raw.createAtmosphereResolvedSkyWGSL('getPrimarySkyColorResolved',{stellarRadiometry:true});
const resolvedWrapper = `
fn evaluateResolvedStellarSky(rd:vec3f)->vec3f {
  let localUp=normalize(uCamPos()-uBodyCenter());
  let body=intersectGravityBody(uCamPos()+localUp*SURFACE_RAY_BIAS,rd);
  let atmosphere=integrateAtmosphereSegment(rd,body,false);
  let sun=opticalDepthToSun(uCamPos()+localUp*SURFACE_RAY_BIAS,normalize(u.sunDirIntensity.xyz),
    uGravityBodyRadius()+max(BODY_ATMOSPHERE_THICKNESS*u.atmosphereColor.x,0.1),BODY_ATMOSPHERE_SCALE_HEIGHT);
  return getPrimarySkyColorResolved(rd,atmosphere,vec2f(body,sun));
}
`;
sources.resolved = sources.current.replace(entry,'')+resolved+resolvedWrapper
  +entry.replace('getPrimarySkyColor(rd)','evaluateResolvedStellarSky(rd)');
await save('resolved.wgsl',sources.resolved);
for(const path of ['shaders/webgpu/ray-stars.js','shaders/webgpu/ray-sky.js','shaders/webgpu/ray-pass-manifest.js',
  'shaders/webgpu/ray-header.js','shaders/webgpu/ray-atmosphere.js','shaders/webgpu/ray-atmosphere-cooperative.js',
  'shaders/webgpu/ray-finish-tone.js','tools/stellar-sky-gpu.mjs'])
  await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
const cases = sunDetail?[
  {name:'surface-point23-noon',height:.23,sun:[0,1,0],exposure:1,air:1,density:1,occluded:0},
  {name:'surface-point23-low-sun',height:.23,sun:[.9998,.02,0],exposure:1,air:1,density:1,occluded:0},
  {name:'surface-two-noon',height:2,sun:[0,1,0],exposure:1,air:1,density:1,occluded:0},
  {name:'orbital-sun',height:200000,sun:[0,1,0],exposure:1,air:1,density:1,occluded:0},
  {name:'vacuum-sun',height:2,sun:[0,1,0],exposure:1,air:0,density:1,occluded:0},
]:[
  {name:'ground-day',height:2,sun:[0,1,0],exposure:1,air:1,density:1,occluded:0},
  {name:'ground-day-occluded',height:2,sun:[0,1,0],exposure:1,air:1,density:1,occluded:1},
  {name:'ground-night',height:2,sun:[0,-1,0],exposure:160,air:1,density:1,occluded:0},
  {name:'ground-twilight',height:2,sun:[.9968017,-.0799147,0],exposure:4,air:1,density:1,occluded:0},
  {name:'orbit-day',height:200000,sun:[0,1,0],exposure:160,air:1,density:1,occluded:0},
  {name:'vacuum-day',height:2,sun:[0,1,0],exposure:160,air:0,density:1,occluded:0},
  {name:'thin-air',height:2,sun:[0,1,0],exposure:1,air:1,density:.01,occluded:0},
];
await save('cases.json',cases);
const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
const report={passed:false,errors:[],compiles:[],cases:[],pins};
await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice(),owned=[],own=value=>(owned.push(value),value);
  device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
  let closing=false;const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')report.errors.push(info.message);});
  const buffer=(size,usage)=>own(device.createBuffer({size,usage}));
  try {
    device.pushErrorScope('validation');
    await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])));
    const frame=buffer(80,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
    const result=buffer(N*48,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
    const read=buffer(result.size,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
    const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform'}},
      {binding:1,visibility:4,buffer:{type:'storage'}}]});
    const group=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:frame}},{binding:1,resource:{buffer:result}}]});
    const pipelines={};
    for(const [name,code]of Object.entries(sources)) {
      await writeFile(join(out,'progress.json'),JSON.stringify({phase:'compile',name}));
      const start=performance.now(),module=device.createShaderModule({code});
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      pipelines[name]=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module,entryPoint:'stellarMain'}});
      report.compiles.push({name,ms:performance.now()-start});
    }
    for(const c of cases) {
      const values=new Float32Array([1,.00465,c.air,c.density,1,0,0,0,...c.sun,36,c.height,c.exposure,0,0,c.occluded,0,0,0]);
      await save(c.name+'-frame.bin',values);device.queue.writeBuffer(frame,0,values);
      const outputs={};
      for(const [name,pipeline]of Object.entries(pipelines)) {
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
        pass.dispatchWorkgroups(W/8,H/8);pass.end();encoder.copyBufferToBuffer(result,0,read,0,result.size);device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);outputs[name]=Buffer.from(read.getMappedRange().slice(0));read.unmap();
        await save(c.name+'-'+name+'.bin',outputs[name]);
        const png=new PNG({width:W,height:H});
        for(let n=0;n<N;n++)for(let k=0;k<4;k++) {
          if(sunDetail){const hdr=outputs[name].readFloatLE(n*48+k*4);assert.ok(Number.isFinite(hdr)&&hdr>=0,c.name+'/'+name+' finite HDR');}
          const value=outputs[name].readFloatLE(n*48+32+k*4);assert.ok(Number.isFinite(value)&&value>=0&&value<=1);
          png.data[n*4+k]=Math.round(value*255);
        }
        await save(c.name+'-'+name+'.png',PNG.sync.write(png));
      }
      let currentDelta=0,legacyDelta=0,nightWitnesses=0,rawStarWitnesses=0;
      for(let n=0;n<N;n++)for(let k=0;k<3;k++) {
        const at=n*48+32+k*4;
        const base=outputs.noStars.readFloatLE(at),cur=outputs.current.readFloatLE(at),old=outputs.legacy.readFloatLE(at);
        assert.equal(Math.round(outputs.resolved.readFloatLE(at)*255),Math.round(cur*255),'Resolved and scalar stellar display agree');
        currentDelta=Math.max(currentDelta,Math.abs(Math.round(cur*255)-Math.round(base*255)));
        legacyDelta=Math.max(legacyDelta,Math.abs(Math.round(old*255)-Math.round(base*255)));
        if(cur-base>1/255)nightWitnesses++;
        if(outputs.current.readFloatLE(n*48+16+k*4)>1e-8)rawStarWitnesses++;
      }
      if(c.name==='ground-day'||c.name==='ground-day-occluded'){assert.ok(currentDelta<=1);assert.ok(legacyDelta>10);}
      if(['ground-night','orbit-day','vacuum-day'].includes(c.name))assert.ok(nightWitnesses>10);
      if(!sunDetail)assert.ok(rawStarWitnesses>10);
      report.cases.push({name:c.name,currentDelta,legacyDelta,nightWitnesses,rawStarWitnesses});
    }
    assert.equal(await device.popErrorScope(),null);assert.deepEqual(report.errors,[]);
  } finally {await device.queue.onSubmittedWorkDone();for(const value of owned.reverse())value.destroy();closing=true;device.destroy();await lost;}
});
report.passed=true;
if(sunDetail)report.scope='Actual canonical scalar/resolved sky near Sun, controlled empty spherical scene with glare; NOT actual client scene, Metal or DOF reproduction';
await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({passed:true,cases:report.cases,compiles:report.compiles}));
