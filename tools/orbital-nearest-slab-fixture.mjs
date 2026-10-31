import {writeFile,mkdir,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {applyOrbitalNearestSlabGraph,ORBITAL_NEAREST_SLAB_WGSL} from './candidates/orbital-nearest-slab.mjs';
const {manifest,ray,builder}=await loadRayTransport('specular');
const graph=manifest.buildSpecularTransportWGSL(ray,{maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false});
const candidate=applyOrbitalNearestSlabGraph(graph,builder.functionRange);
const base=graph.files['specular-expand.wgsl'];
const entry=condition=>`
struct SlabRay { origin:vec4f, direction:vec4f }
@group(3) @binding(0) var<storage,read> slabRays:array<SlabRay>;
@group(3) @binding(1) var<storage,read_write> slabResults:array<vec4u>;
@compute @workgroup_size(32) fn slabMain(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&slabRays)){return;}
 let ray=slabRays[id.x];let knownT=ray.origin.w;
 var best=knownT;
 let excluded=${condition};
 if(!excluded){
  let hoop=intersectOrbitalHoops(ray.origin.xyz,ray.direction.xyz);
  if(hoop>0.0&&(!(best>0.0)||hoop<best)){best=hoop;}
  let tube=intersectOrbitalTube(ray.origin.xyz,ray.direction.xyz);
  if(tube>0.0&&(!(best>0.0)||tube<best)){best=tube;}
 }
 slabResults[id.x]=vec4u(bitcast<u32>(best),select(0u,1u,excluded),id.x,0x51ab1234u);
}`;
// The transport helper exposes the canonical selector through its VM window.
const {readFile}=await import('node:fs/promises');const vm=await import('node:vm');
const context={window:{}};vm.createContext(context);
vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
const select=source=>context.window.EngineWgslModuleSelector.selectStageModuleSource(source,'slabMain');
const sources={reference:select(base+entry('false')),
 candidate:select(candidate.files['specular-expand.wgsl']+entry('orbitalNearestSlabExcluded(ray.origin.xyz,ray.direction.xyz,knownT)')),
 omitted:select(base+entry('true')),
 debug:select(base+entry('false').replace('slabResults[id.x]=vec4u(bitcast<u32>(best),select(0u,1u,excluded),id.x,0x51ab1234u);',
  'slabResults[id.x]=bitcast<vec4u>(vec4f(best,intersectOrbitalHoops(ray.origin.xyz,ray.direction.xyz),intersectOrbitalTube(ray.origin.xyz,ray.direction.xyz),orbitalLocalPoint(ray.origin.xyz).y));'))};
if(!sources.candidate.includes(ORBITAL_NEAREST_SLAB_WGSL.trim()))throw Error('Candidate helper drift');
const hash=text=>createHash('sha256').update(text).digest('hex');
const header=base.match(/struct FrameUniforms \{([\s\S]*?)\n\};/);if(!header)throw Error('Uniform declaration');
const names=Array.from(header[1].matchAll(/^\s*(\w+): vec4f,/gm),m=>m[1]);
if(names.length!==31)throw Error('Uniform layout changed');
const uniforms=new Float32Array(names.length*4),set=(name,values)=>{const i=names.indexOf(name);if(i<0)throw Error(name);uniforms.set(values,i*4);};
set('resolutionEyeTime',[788,559,0,0]);set('camPosFov',[0,0,0,120]);set('characterParams',[0,6371000,0,0]);
set('orbitalFrame',[1,0,0,0]);set('orbitalDetail',[0,24,3,0]);
let state=0x781e849;const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/2**32);
const cases=[];
for(const name of ['surface-close','inside-tube','mixed-boundaries','space-nonunit']){
 const rays=new Float32Array(4096*8);
 for(let i=0;i<4096;i++){
  let x=0,y=0,z=0,t=1+random()*100;
  if(name==='surface-close'){x=(random()-.5)*50;y=2490000+(random()-.5)*100;z=(random()-.5)*50;}
  if(name==='inside-tube'){x=(random()-.5)*10;y=(random()-.5)*10;t=200+random()*500;}
  if(name==='mixed-boundaries'){x=(random()-.5)*300;y=(random()-.5)*400;t=1+random()*500;}
  if(name==='space-nonunit'){x=(random()-.5)*1e6;y=(random()-.5)*1e7;t=10**(-3+random()*9);}
  let dx=random()*2-1,dy=random()*2-1,dz=random()*2-1;
  const scale=(name==='space-nonunit'?10**(-3+random()*6):1)/Math.hypot(dx,dy,dz);dx*=scale;dy*=scale;dz*=scale;
  rays.set([x,y,z,t,dx,dy,dz,0],i*8);
 }
 cases.push({name,rays:Array.from(rays)});
}
const fixture={scope:'Controlled original orbital solver calls plus synthetic knownT. NOT captured secondary nearest-hit state or full scene timing.',
 hashes:Object.fromEntries(Object.entries(sources).map(([name,source])=>[name,hash(source)])),sources,uniforms:Array.from(uniforms),cases};
const output=resolve(process.argv[2]??'dist/tests');await mkdir(output,{recursive:true});
await writeFile(join(output,'orbital-nearest-slab-fixture.json'),JSON.stringify(fixture));
await copyFile(new URL('../tests/orbital-nearest-slab-gpu.html',import.meta.url),join(output,'orbital-nearest-slab-gpu.html'));
console.log(JSON.stringify({output,hashes:fixture.hashes,cases:cases.length,raysPerCase:4096,scope:fixture.scope}));
