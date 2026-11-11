import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {runNumericGpuFixture} from './indirect-energy-gpu.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

export async function buildAtmosphereQueryBudgetFixture(){
  const h=await loadRayTransport('direct'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  const atmosphere=ray.createRayAtmosphereWGSL(),effects=ray.createRayProEffectsAtmosWGSL();
  const n=144,stride=28;
  const common=`
struct Frame {atmosphereParams:vec4f,atmosphereColor:vec4f,sunDirIntensity:vec4f,params0:vec4f,lightColor:vec4f}
struct Hit {t:f32,isRing:f32,normal:vec3f,emission:f32,color:vec3f}
var<private> u:Frame;var<private> currentPath:f32;var<private> currentBlocked:f32;var<private> queries:u32;
@group(0) @binding(0) var<storage,read_write> output:array<vec4f>;
const BODY_ATMOSPHERE_THICKNESS=100000.;const BODY_ATMOSPHERE_SCALE_HEIGHT=8500.;const SURFACE_RAY_BIAS=.01;
fn uCamPos()->vec3f{return vec3f(0.,0.,10.);}fn uBodyCenter()->vec3f{return vec3f(0.);}
fn uGravityBodyRadius()->f32{return 6371000.;}fn heightAboveGravityBody(pos:vec3f)->f32{return 0.;}
fn intersectGravityBody(ro:vec3f,rd:vec3f)->f32{queries++;return select(-1.,1.,currentBlocked>.5);}
fn intersectGravityBodyShellRange(ro:vec3f,rd:vec3f,radius:f32)->vec2f{return vec2f(0.,select(currentPath,2000.,rd.x>.5));}
fn integrateClouds(rd:vec3f,t:f32)->vec4f{return vec4f(0.);}
fn setup(i:u32){
 let paths=array<f32,8>(0.,.01,.1,1.,10.,100.,1000.,100000.);
 let density=array<f32,3>(.01,1.,10.);let power=array<f32,3>(0.,36.,1000000.);
 currentPath=paths[i%8u];currentBlocked=f32((i/24u)%2u);
 u.atmosphereParams=vec4f(1.,.00465,1.,density[(i/8u)%3u]);u.atmosphereColor=vec4f(1.,0.,0.,0.);
 u.sunDirIntensity=vec4f(1.,0.,0.,power[i/48u]);u.params0=vec4f(0.,0.,.2,0.);u.lightColor=vec4f(2.,1.,.5,0.);
}
`+ray.createSolarUnitsWGSL()+atmosphere
    +h.builder.functionRange(ray.createRaySkyWGSL(),'atmosphereVolumeToSurface').text+effects;
  let source=h.window.EngineAtmosphereQueryBudget.build(common,1e-4);
  const original=h.builder.functionRange(common,'applyProEffectsAtmos').text.replace('fn applyProEffectsAtmos(', 'fn referenceEffects(');
  source+='\n'+original+`
@compute @workgroup_size(8) fn checkMain(@builtin(global_invocation_id) gid:vec3u){
 let i=gid.x;if(i>=144u){return;}setup(i);let rd=vec3f(0.,0.,1.);queries=0u;
 let a=integrateAtmosphereSegment(rd,currentPath,false);let qa=queries;queries=0u;
 let b=integrateAtmosphereSegmentBounded(rd,currentPath,false,vec3f(1e-4));let qb=queries;
 let bases=array<f32,4>(0.,.1,1.,1024.);let base=vec3f(bases[i%4u]);
 var hit:Hit;hit.t=currentPath;hit.normal=vec3f(0.,0.,1.);hit.color=vec3f(.5);
 queries=0u;let before=referenceEffects(rd,hit,base,currentPath,true);let qBefore=queries;
 queries=0u;let after=applyProEffectsAtmos(rd,hit,base,currentPath,true);let qAfter=queries;
 output[i*7u]=vec4f(a.scatter,1.);output[i*7u+1u]=vec4f(b.scatter,1.);
 output[i*7u+2u]=vec4f(a.transmission,f32(qa));output[i*7u+3u]=vec4f(b.transmission,f32(qb));
 output[i*7u+4u]=vec4f(before,f32(qBefore));output[i*7u+5u]=vec4f(after,f32(qAfter));
 output[i*7u+6u]=vec4f(currentPath,currentBlocked,u.sunDirIntensity.w,f32(i));
}
`;
  const compare=values=>{
    if(values.length!==n*stride||!values.every(Number.isFinite))return false;
    let saved=0,retained=0;
    for(let i=0;i<n;i++){
      const p=i*stride;
      for(let k=0;k<3;k++){
        const a=values[p+k],b=values[p+4+k];
        if(Math.abs(b-a)>1e-4+Math.abs(a)*2e-6)return false;
        if(values[p+8+k]!==values[p+12+k])return false;
        if(Math.abs(values[p+20+k]-values[p+16+k])>1e-4+Math.abs(values[p+16+k])*2e-6)return false;
      }
      const qa=values[p+11],qb=values[p+15];
      if(!Number.isInteger(qa)||!Number.isInteger(qb)||qb<0||qb>qa)return false;
      saved+=qa-qb;if(qb>0)retained++;
    }
    return saved>0&&retained>0;
  };
  const mutant=source.replace('if (all(charge <= remainingBudget)) {','if (true) {')
    .replace('if (all(potential >= vec3f(0.0)) && all(potential <= vec3f(remainingBudget) / 4294967296.0)) {','if (true) {');
  assert.notEqual(source,mutant);
  return {source,mutant,controlName:'unbounded-visibility-control',floatCount:n*stride,expected:[],workgroups:n/8,compare,
    scope:'Actual RGB/sunless bounded primary source with controlled homogeneous geometry; not real terrain, full HDR/frame cost, browser or native acceptance.'};
}
const [dawn,destination,child]=process.argv.slice(2);
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(child==='child'){await mkdir(destination);await runNumericGpuFixture(resolve(dawn),resolve(destination),await buildAtmosphereQueryBudgetFixture());}
  else{
    assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
      {deadlineMs:90000,onOutput(name,data){logs[name].push(data);}});
    for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
    await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}
