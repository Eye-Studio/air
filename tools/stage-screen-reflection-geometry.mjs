import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {createScreenReflectionGeometryWGSL} from '../shaders/webgpu/screen-reflection-geometry.mjs';

const destination=resolve(process.argv[2]||'dist'),root=resolve(import.meta.dirname,'..');
const {ray,manifest,window:host}=await loadRayTransport('specular');
const source=manifest.buildSpecularTransportWGSL(ray,{maxSpheres:1,worldGeometry:true,
  globalRelief:true,primaryWater:false,cloudTransport:false}).files['specular-prepare.wgsl'];
const range=host.EngineWgslModuleSelector.functionRange;
const header=ray.createRayHeaderWGSL(1,true);
const functions=['uResolution','uEyeOffsetX','uCamForward','uCamRight','uCamUp','uCamPos','uFov',
  'uAperture','uFocusDist','coverageSampleFramebufferOffset','proScreenUv','proCameraRay',
  'unpackHitFlags','proRasterRigidFlag','loadPrimaryHit','makeHit'];
const hit=source.match(/struct Hit\s*\{[\s\S]*?\};/)[0];
const code=`struct Camera {
resolutionEyeTime:vec4f,cameraForward:vec4f,cameraRight:vec4f,cameraUp:vec4f,
camPosFov:vec4f,camAnglesApertureFocus:vec4f,orbitalDetail:vec4f,prevCamRight:vec4f,
};
@group(0) @binding(0) var<uniform> u:Camera;
${['rgba32float','rgba16float','rgba16float','rgba16float'].map((format,i)=>
  `@group(1) @binding(${i}) var gbufHit${i}:texture_storage_2d<${format},read>;`).join('\n')}
${hit}
${functions.map(name=>range(new RegExp('\\bfn '+name+'\\s*\\(').test(source)?source:header,name).text).join('\n')}
// Controlled fallback witness, not a real world-geometry implementation.
fn traceScene(origin:vec3f,direction:vec3f)->Hit{var hit=makeHit();hit.t=0.5;return hit;}
${createScreenReflectionGeometryWGSL()}
struct Query{origin:vec4f,direction:vec4f};
struct Result{value:vec4f,completion:vec4u};
@group(2) @binding(0) var<storage,read> queries:array<Query>;
@group(2) @binding(1) var<storage,read_write> results:array<Result>;
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) gid:vec3u){
if(gid.x>=arrayLength(&queries)){return;}let q=queries[gid.x];
var value:vec4f;
if(q.origin.w==0.0){let d=screenReflectionDepth(q.origin.xyz);value=vec4f(vec2f(d.pixel),d.gap,d.depth);}
else{var h=makeHit();if(q.origin.w==1.0){h=screenReflectionGeometry(q.origin.xyz,q.direction.xyz);}
else if(q.origin.w==3.0){h=traceScene(q.origin.xyz,q.direction.xyz);}
else{h=traceSceneHybridReflection(q.origin.xyz,q.direction.xyz);}value=vec4f(h.t,h.normal.z,h.isGravityBody,h.color.x);}
results[gid.x].value=value;results[gid.x].completion=vec4u(0x41495201u,gid.x,0u,0u);
}`;
await mkdir(resolve(destination,'tests'),{recursive:true});
const params={maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false,
  lineLighting:false,reliefSourceCapability:'single-point-v3',reliefDirectionalBounds:true,
  solarParentDirectionalBounds:true,pointSampleFusion:true};
const productionPair=[false,true].map(enabled=>{
  const graph=manifest.buildSpecularTransportWGSL(ray,{...params,screenReflectionGeometry:enabled});
  const code=graph.files['specular-expand.wgsl'];
  return {name:enabled?'candidate':'original',code,sha256:createHash('sha256').update(code).digest('hex')};
});
await writeFile(resolve(destination,'tests/screen-reflection-fixture.json'),JSON.stringify({code,productionPair,params,
  sha256:createHash('sha256').update(code).digest('hex'),scope:'Controlled real GPU projection/geometry/fallback; not scene HDR or performance'}));
await copyFile(resolve(root,'tests/screen-reflection-geometry-gpu.html'),resolve(destination,'tests/screen-reflection-geometry-gpu.html'));
await copyFile(resolve(root,'tests/screen-reflection-pipeline-gpu.html'),resolve(destination,'tests/screen-reflection-pipeline-gpu.html'));
console.log(JSON.stringify({destination,shaderSHA256:createHash('sha256').update(code).digest('hex')}));
