import {readFileSync} from 'node:fs';
import {mkdir,writeFile,copyFile} from 'node:fs/promises';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import {createPointHeightField} from '../engine/terrain/point-height-field.mjs';
import {createPointRelief} from '../engine/terrain/point-relief.mjs';
import {decodeGlobalRelief,encodeGlobalRelief} from '../engine/terrain/global-relief.mjs';
import {installOneSidedReliefStep} from './candidates/relief-one-sided-step.mjs';
import {functionText} from './candidates/terrain-distance.mjs';

export function buildOneSidedReliefFixture(){
 const context={window:{}};
 for(const file of ['global-relief','ray-intersections'])vm.runInNewContext(readFileSync(new URL(`../shaders/webgpu/${file}.js`,import.meta.url),'utf8'),context);
 const ray=context.window.EngineShaderChunks.webgpuRay;
 const shell=functionText(ray.createRayIntersectionsWGSL(),'intersectGravityBodyShellRange');
 const original=ray.createGlobalReliefWGSL(),R=6371000,rad=Math.PI/180;
 const lat=55.8,lon=37.5;
 const position=(latitude,longitude,r)=>[r*Math.cos(latitude*rad)*Math.sin(longitude*rad),r*Math.sin(latitude*rad),r*Math.cos(latitude*rad)*Math.cos(longitude*rad)];
 const eye=position(lat,lon,R+5000),up=position(lat,lon,1),east=[Math.cos(lon*rad),0,-Math.sin(lon*rad)];
 const north=[-Math.sin(lat*rad)*Math.sin(lon*rad),Math.cos(lat*rad),-Math.sin(lat*rad)*Math.cos(lon*rad)];
 const cases=[],labels=[];
 for(const [y,x]of [[0,0],[-.4,0],[.4,0],[0,-.4],[0,.4],[-.49,.49],[.6,0]])
  for(const h of [-3,.2,3,100])for(const [e,n,u]of [[0,0,1],[.5,0,1],[0,.5,1],[1,0,.01],[-1,0,.01],[0,1,.01],[0,0,-1],[.5,0,-1]]){
   const phi=lat+y*.05,lambda=lon+x*.05;
   const p=position(phi,lambda,R+100+h),d=up.map((v,i)=>v*u+east[i]*e+north[i]*n),len=Math.hypot(...d);
   cases.push([...p.map((v,i)=>v-eye[i]),0,...d.map(v=>v/len),0]);
   labels.push({x,y,height:h,direction:[e,n,u]});
  }
 const parent=decodeGlobalRelief(encodeGlobalRelief(4,2,new Float32Array(8).fill(100)));
 const scenarios=[];
 for(const shape of ['flat','ramp','ridge']){
  const size=129,bytes=new Uint8Array(size*size*4),view=new DataView(bytes.buffer);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const value=shape==='flat'?100:shape==='ramp'?100+(x-64)*.2:100+30*Math.exp(-(((x-64)/3)**2))+5*Math.sin(y*.17);
   view.setFloat32(4*(y*size+x),value,true);
  }
  const field=createPointHeightField(bytes,{width:size,height:size,origin:[lon-.025,lat+.025],step:[.05/128,-.05/128],grid:'PixelIsPoint',dataType:'float32-le',horizontalCrs:4326,verticalCrs:3855,units:'metres'},{blendCells:16});
  scenarios.push({shape,packet:Array.from(createPointRelief(parent,field,{radius:R}).gpuPacket(R,{bodyCenter:[0,0,0],renderOrigin:eye}))});
 }
 const common=`fn uGravityBodyRadius()->f32{return 6371000.;}
fn uCameraHeight()->f32{return 5000.;} fn uCamPos()->vec3f{return vec3f(0.);}
fn uBodyCenter()->vec3f{return vec3f(${eye.map(v=>-Math.fround(v)).join(',')});}
${shell}
var<private> queryCount:u32=0u;
var<private> certificateCount:u32=0u;
`;
 const entry=`struct RayCase{origin:vec4f,direction:vec4f}
@group(0) @binding(0) var<storage,read> cases:array<RayCase>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(32) fn checkMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&cases)){return;}
 let t=intersectGlobalReliefDistance(cases[id.x].origin.xyz,cases[id.x].direction.xyz,.01,40000.);
 results[id.x]=vec4f(t,f32(queryCount),f32(certificateCount),1234.);
}`;
 const instrument=source=>source.replace('fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {',
  'fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {\n  queryCount++;');
 const changed=installOneSidedReliefStep(original).replace('    return vec3f(margin / rdLen, reach, 2.0);',
  '    certificateCount++;\n    return vec3f(margin / rdLen, reach, 2.0);');
 return {sources:[common+instrument(original)+entry,common+instrument(changed)+entry],cases,labels,scenarios,
  scope:'Actual global/fine relief roots and query counts on synthetic v3 packets; not full scene/FPS or real DEM quality'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const fixture=buildOneSidedReliefFixture();
 if(process.argv.includes('--stage')){
  const dir=new URL('../dist/tests/',import.meta.url);await mkdir(dir,{recursive:true});
  await writeFile(new URL('relief-one-sided-fixture.json',dir),JSON.stringify(fixture));
  await copyFile(new URL('../tests/relief-one-sided-gpu.html',import.meta.url),new URL('relief-one-sided-gpu.html',dir));
  console.log(JSON.stringify({staged:true,cases:fixture.cases.length,scenarios:fixture.scenarios.length,scope:fixture.scope}));
 }else process.stdout.write(JSON.stringify(fixture));
}
