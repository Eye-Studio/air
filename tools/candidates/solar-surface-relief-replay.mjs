import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {summarizeSolarLeafWorkload} from './solar-leaf-workload.mjs';
import {applySolarParentERPSource} from './solar-parent-erp.mjs';
import {applySolarComposedERPSource} from './solar-composed-erp.mjs';

const PINS={specularSolarLight:0x06276d98,shadeSolarInternal:0x2f7fe760,
 sunAtmosphereColor:0x3311e708,opticalDepthToSun:0x12980a8b,
 intersectGravityBodyDistanceHit:0x3e6a122c,cloudOpticalDepth:0xa382bce5,
 globalReliefTraceSample:0xca82fedf,globalReliefField:0x59e9b086,
 intersectGlobalReliefDistance:0xb3525c92,getSkyColorInternal:0x8fd33308};
function pinned(source,name,range){
 const r=range(source,name);let h=2166136261;
 if(!r||source.slice(r.start,r.end)!==r.text||source.indexOf(`fn ${name}(`)!==r.start
  ||source.indexOf(`fn ${name}(`,r.start+1)!==-1)throw Error('Solar caller range drift: '+name);
 for(const c of r.text)h=Math.imul(h^c.charCodeAt(0),16777619)>>>0;
 if(h!==PINS[name])throw Error('Solar caller policy drift: '+name);
 return r;
}

/** Actual post-Lighting gravity-leaf callers, not Sun rays at reflected origins.
 * Executes only the global relief COMPONENT of their optical-depth body query.
 * Explicit terrain masking/nearest selection, OD integration and final light
 * output are deliberately excluded. No full Solar equivalence or FPS claim.
 */
export async function buildSolarSurfaceReliefReplay(packet,{sourceTransform,caller='surface-sun'}={}){
 if(packet?.capturePoint!=='after-specularLighting'||packet.metadata?.capturePoint!=='after-specularLighting')
  throw Error('Authentic post-Lighting packet required');
 if(!['surface-sun','sky-body'].includes(caller))throw Error('Unsupported actual Solar caller');
 if(sourceTransform!==undefined&&sourceTransform!==applySolarParentERPSource&&sourceTransform!==applySolarComposedERPSource)
  throw Error('Unsupported Solar replay transform');
 // Own the complete generation before loading helper code asynchronously.
 const metadata=structuredClone(packet.metadata),sections={};
 for(const name of ['scratch','tile','uniforms','relief','solar']){
  if(!(packet.sections?.[name] instanceof Uint8Array))throw Error('Solar replay section bytes required');
  sections[name]=new Uint8Array(packet.sections[name]);
 }
 packet={capturePoint:packet.capturePoint,metadata,sections};
 const summary=summarizeSolarLeafWorkload({...packet.sections,manifest:packet.metadata.manifest});
 const context={window:{}};vm.createContext(context);
 vm.runInContext(await readFile(new URL('../../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
 const {functionRange,selectStageModuleSource}=context.window.EngineWgslModuleSelector;
 let source=new TextDecoder('utf-8',{fatal:true}).decode(packet.sections.solar);
 if(/solarSurfaceReplay|@group\(3\)/.test(source))throw Error('Solar replay binding/name collision');
 const ranges=Object.fromEntries(Object.keys(PINS).map(name=>[name,pinned(source,name,functionRange)]));
 if(functionRange(source,'softSunDiffuse').text!=='fn softSunDiffuse(ndotl: f32) -> f32 {\n  return max(ndotl, 0.0);\n}')
  throw Error('Solar incidence policy drift');
 if(!/\bconst SURFACE_RAY_BIAS = 2\.0;/.test(source))throw Error('Solar body bias policy drift');
 const layouts=packet.metadata.manifest.layouts;
 const offset=(type,name)=>layouts[type].members.find(m=>m.name===name).offset;
 const hit=offset('SpecularCompactPixel','leaf')+offset('SpecularContinuationLeaf','hit');
 const input=new DataView(packet.sections.scratch.buffer,packet.sections.scratch.byteOffset,packet.sections.scratch.byteLength);
 const indices=[];
 for(let i=0;i<summary.categories.length;i++)if(caller==='sky-body'?summary.categories[i]==='sky':
  summary.categories[i]==='shadedSurface'&&input.getFloat32(i*384+hit+offset('Hit','isGravityBody'),true)>.5)indices.push(i);
 if(!indices.length)throw Error('No actual shaded gravity/sky leaves');
 const leaves=new Uint8Array(indices.length*384),pixels=new Uint32Array(indices.length*2);
 indices.forEach((index,i)=>{leaves.set(packet.sections.scratch.subarray(index*384,(index+1)*384),i*384);
  pixels.set(summary.pixelIds.subarray(index*2,index*2+2),i*2);});
 if(sourceTransform!==undefined){
  const original=source;source=sourceTransform(original,functionRange);
  if(typeof source!=='string'||source===original||source.length>2*1024*1024)throw Error('Changed bounded Solar replay source required');
  for(const name of Object.keys(PINS).filter(name=>name!=='globalReliefTraceSample'))
   if(functionRange(source,name).text!==functionRange(original,name).text)throw Error('Solar replay field/solver changed: '+name);
 }
 const sample=functionRange(source,'globalReliefTraceSample');
 source=source.slice(0,sample.start)+sample.text.replace('{','{ solarSurfaceReplayQueries++;')+source.slice(sample.end);
 const entry=`
var<private> solarSurfaceReplayQueries:u32=0u;
@group(3) @binding(0) var<storage,read> solarSurfaceReplayLeaves:array<SpecularCompactPixel>;
@group(3) @binding(1) var<storage,read_write> solarSurfaceReplayResults:array<vec4f>;
@compute @workgroup_size(32)
fn solarSurfaceReplayMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&solarSurfaceReplayLeaves)){return;}
 solarSurfaceReplayResults[id.x]=vec4f(-1.0,0.0,0.0,1234.0);
 let pixel=solarSurfaceReplayLeaves[id.x];let leaf=pixel.leaf;
 if(pixel.isSpecular<0.5||pixel.usePassThrough>0.5||pixel.base.applyReflection<0.5
  ||leaf.hit.t<0.0||!(leaf.useShaded>0.5)||leaf.hit.emission>0.001
  ||!(leaf.hit.isGravityBody>0.5)){return;}
 // Canonical dry gravity leaves select mainShadows=0. Clear-bank cloud OD is
 // exactly zero, hence sunShadow stays one before sunAtmosphereColor.
 let sunDir=normalize(u.sunDirIntensity.xyz);
 if(!(u.atmosphereParams.x>0.5&&u.sunDirIntensity.w>0.001)){return;}
 let sunDiff=softSunDiffuse(dot(leaf.hit.normal,sunDir));
 if(!(sunDiff>0.0001&&u.atmosphereParams.z>0.5)){return;}
 if(uGravityBodyRadius()<0.5||!globalReliefEnabled()){return;}
 let pos=leaf.ro+leaf.rd*leaf.hit.t;
 let up=normalize(pos-uBodyCenter());
 let queryOrigin=pos+up*SURFACE_RAY_BIAS;
 let root=intersectGlobalReliefDistance(queryOrigin,sunDir,0.01,1.0e12);
 solarSurfaceReplayResults[id.x]=vec4f(root,f32(solarSurfaceReplayQueries),1.0,1234.0);
}`;
 let selectedEntry=entry;
 if(caller==='sky-body'){
  const start=entry.indexOf(' if(pixel.isSpecular<0.5'),end=entry.indexOf(' let root=');
  if(start<0||end<=start)throw Error('Sky caller entry anchors');
  selectedEntry=entry.slice(0,start)+` if(pixel.isSpecular<0.5||pixel.usePassThrough>0.5||pixel.base.applyReflection<0.5
  ||!(leaf.hit.t<0.0)){return;}
 if(uGravityBodyRadius()<0.5||!globalReliefEnabled()){return;}
 // Canonical getSkyColorInternal body clipping originates at the CAMERA,
 // not at the reflected surface. Do not substitute leaf.ro here.
 let localUp=normalize(uCamPos()-uBodyCenter());
 let queryOrigin=uCamPos()+localUp*SURFACE_RAY_BIAS;
 let sunDir=leaf.rd;
`+entry.slice(end);
 }
 const code=selectStageModuleSource(source+selectedEntry,'solarSurfaceReplayMain');
 // The selector retains global declarations; auto layout uses only reachable
 // resources. Reject accidental geometry/light closures, not unused globals.
 if(!code.includes('@group(0) @binding(18)')
  ||/\bfn (?:intersectTerrainPatch|directionalShadow|shadeSolarInternal|getSkyColor)\(/.test(code))throw Error('Unexpected replay closure');
 return {code,entryPoint:'solarSurfaceReplayMain',leaves,pixels,
  uniforms:packet.sections.uniforms.slice(),relief:packet.sections.relief.slice(),count:indices.length,
  inputSummary:summary.counts,caller,
  scope:caller==='sky-body'
   ?'Authentic captured sky-leaf initial CAMERA-origin body-clipping global root component. Excludes Sun/volume queries, explicit terrain masking/selection, final sky radiance and game FPS.'
   :'Authentic captured gravity-surface Solar caller subset, GPU-computed production position/bias/guards and original global relief component. Excludes sky, other surfaces, explicit terrain masking/selection, OD integration, final lighting and game FPS.'};
}
