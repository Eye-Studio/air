import{readFileSync}from'node:fs';
import vm from'node:vm';
import{createTerrainHitPassFixture}from'./terrain-hit-pass-fixture.mjs';
import{loadRayTransport}from'../tests/helpers/ray-transport.mjs';
import{decodeGlobalRelief}from'../engine/terrain/global-relief.mjs';
import{createTerrainPrimaryConsumerWGSL}from'../shaders/webgpu/terrain-primary-consumer.mjs';

export async function createTerrainPrimaryConsumerFixture(){
  const hit=await createTerrainHitPassFixture(),transport=await loadRayTransport('specular');
  const scope=vm.createContext({window:{},Float64Array,Float32Array});
  vm.runInContext(readFileSync(new URL('../engine/terrain/gpu-packet.js',import.meta.url),'utf8'),scope);
  const patch={...hit.patch,mesh:{...hit.patch.mesh,positions:Float64Array.from(hit.patch.mesh.positions)}};
  const camera=hit.views[0].projectionOptions.camera.position;
  const terrain=scope.window.EngineTerrainGpuPacket.pack(patch,{x:camera[0],y:camera[1],z:camera[2]});
  const trace=transport.manifest.buildRayPassWGSL(transport.ray,'trace',{maxSpheres:32,globalRelief:true,worldGeometry:true});
  // Diagnostic-only raw bodyDistance uses f32, never orbital-distance half words.
  function diagnostic(source,candidate){
    const call=candidate?'terrainPrimarySceneResult(camPos, rd, 0.0, terrainPrimaryHint(pixel, camPos))':'traceSceneResult(camPos, rd, 0.0)';
    const original=candidate?'  let hit = terrainPrimarySceneResult(camPos, rd, 0.0, terrainPrimaryHint(pixel, camPos)).hit;':'  let hit = traceScene(camPos, rd);';
    if(source.split(original).length!==2)throw Error('Primary diagnostic entry drift');
    let result=source.replace(original,`  let result = ${call};\n  let hit = result.hit;`)
      .replace('  storePrimaryHit(pixel, hit);','  storePrimaryHit(pixel, hit);\n  textureStore(gbufHit3, pixel, vec4f(hit.uv, result.bodyDistance, 0.0));')
      .replace(/(var gbufHit3: texture_storage_2d<)rgba16float(, write>)/,'$1rgba32float$2');
    // Diagnostic-only call counts; never use this instrumented shader for timing.
    for(const name of ['intersectTerrainPatch','intersectGlobalRelief']){
      if(result.split(`fn ${name}(`).length!==2)throw Error('Primary query diagnostic drift');
      result=result.replace(`fn ${name}(`,`fn diagnosticOriginal_${name}(`);
    }
    return result+`
@group(3) @binding(0) var<storage,read_write> queryCounts: array<atomic<u32>>;
fn intersectTerrainPatch(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> vec4f {
  atomicAdd(&queryCounts[0],1u); return diagnosticOriginal_intersectTerrainPatch(ro,rd,minT,maxT);
}
fn intersectGlobalRelief(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> vec4f {
  atomicAdd(&queryCounts[1],1u); return diagnosticOriginal_intersectGlobalRelief(ro,rd,minT,maxT);
}
`;
  }
  const fields=[...trace.match(/struct FrameUniforms \{([\s\S]*?)\};/)[1].matchAll(/(\w+): vec4f/g)].map(m=>m[1]);
  const uniforms=[...hit.views[0].cameraUniforms];
  const set=(name,values)=>uniforms.splice(fields.indexOf(name)*4,values.length,...values);
  // uCameraHeight is height above the reference radius, NOT clearance above DEM.
  set('bodyCenterRadius',camera.map(v=>-v).concat(Math.hypot(...camera)-6371000));set('characterParams',[0,6371000,0,0]);
  set('orbitalFrame',[1,0,-200000,0]);
  const right=hit.views[0].projectionOptions.camera.right,forward=hit.views[0].projectionOptions.camera.forward;
  const up=hit.views[0].projectionOptions.camera.up;
  const spheres=new Float32Array(32*16);spheres.set([...forward.map(v=>v*1.1),.25,.7,.1,.1,.05,.4,0,0,0]);
  const center=forward.map((v,i)=>v*2+right[i]*.6);
  const boxes=new Float32Array([...center,.3,...right,.3,...up,.3,...forward,.1,.2,.65,.3,.8,0,0,0,0]);
  const options=structuredClone(hit.views[0].projectionOptions);options.near=1e-5;options.far=null;
  // Authored below-datum valley viewed from outside its footprint: the earlier
  // unmasked global root must win even if the prepass sees the valley behind it.
  const valley=structuredClone(hit.patch);
  valley.mesh.positions=valley.mesh.positions.map((v,i)=>v-(i%3===1?8:0));
  const axis=name=>['x','y','z'].map(k=>valley.frame[name][k]);
  const e=axis('east'),u=axis('up'),s=axis('south'),pitch=.4;
  const valleyPosition=['x','y','z'].map((k,i)=>valley.frame.origin[k]-20*e[i]+1.75*u[i]);
  const valleyForward=e.map((v,i)=>Math.cos(pitch)*v-Math.sin(pitch)*u[i]);
  const valleyUp=u.map((v,i)=>Math.cos(pitch)*v+Math.sin(pitch)*e[i]);
  const valleyOptions=structuredClone(options);valleyOptions.camera={position:valleyPosition,right:s,up:valleyUp,forward:valleyForward};
  const valleyFrame=[...uniforms],valleyCamera=[...hit.views[0].cameraUniforms];
  for(const array of [valleyFrame,valleyCamera])for(const[name,values]of [['cameraRight',s],['cameraUp',valleyUp],['cameraForward',valleyForward]])array.splice(fields.indexOf(name)*4,3,...values);
  valleyFrame.splice(fields.indexOf('bodyCenterRadius')*4,4,...valleyPosition.map(v=>-v),Math.hypot(...valleyPosition)-6371000);
  const valleyTerrain=scope.window.EngineTerrainGpuPacket.pack({...valley,mesh:{...valley.mesh,positions:Float64Array.from(valley.mesh.positions)}},
    {x:valleyPosition[0],y:valleyPosition[1],z:valleyPosition[2]});
  return{width:32,height:24,patch:hit.patch,hitWGSL:hit.wgsl,cameraByteLength:hit.cameraByteLength,projectionOptions:options,
    cameraUniforms:hit.views[0].cameraUniforms,uniforms,fields,terrain:Array.from(terrain),spheres:Array.from(spheres),boxes:Array.from(boxes),
    canonical:diagnostic(trace,false),candidate:diagnostic(createTerrainPrimaryConsumerWGSL(trace,transport.window.EngineWgslModuleSelector),true),
    distanceAllowanceMeters:1e-4,normalAllowance:2e-4,colorAllowance:.002,queryInstrumentation:true,
    earlierGlobal:{patch:valley,projectionOptions:valleyOptions,cameraUniforms:valleyCamera,uniforms:valleyFrame,terrain:Array.from(valleyTerrain)}};
}
export function createTerrainPrimaryGlobalPacket(){
  return decodeGlobalRelief(readFileSync(new URL('../assets/world/terrain/global/relief-10min.airdem',import.meta.url))).gpuPacket(6371000);
}
