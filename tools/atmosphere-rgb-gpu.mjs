import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {runNumericGpuFixture} from './indirect-energy-gpu.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {createHistoricalRgbProvider} from '../tests/helpers/historical-rgb-provider.mjs';

export const rgbAtmosphereCases=Object.freeze([
  ...[0,1000,100000,1000000].flatMap(path=>[.01,1,10].map(density=>({path,density,air:1,power:36,blocked:0}))),
  {path:100000,density:1,air:0,power:36,blocked:0},
  {path:100000,density:1,air:1,power:0,blocked:0},
  {path:100000,density:1,air:1,power:36,blocked:1},
  {path:100000,density:0,air:1,power:36,blocked:0},
].map(Object.freeze));

/** Independent homogeneous-medium closed form, not the shader's loop. */
export function rgbAtmosphereReference(c) {
  const mu=-1,g=.76,phaseR=.0596831*(1+mu*mu),
    phaseM=.0795775*(1-g*g)/Math.pow(1+g*g-2*g*mu,1.5);
  const transmission=[],scatter=[];
  for(const rayleigh of [5.802e-6,13.558e-6,33.100e-6]) {
    const beta=(rayleigh+5e-6)*c.density;
    const t=c.air?Math.exp(-beta*c.path):1;
    transmission.push(t);
    scatter.push(c.air&&!c.blocked?(rayleigh*phaseR+5e-6*phaseM)*c.density/Math.max(beta,1e-12)
      *(1-t)*Math.exp(-beta*2000)*c.power*.06*Math.PI:0);
  }
  return [...scatter,1,...transmission,1,...scatter.map((v,k)=>v+[.2,.4,.8][k]*transmission[k]),1,1,0,0,1];
}

export async function buildRgbAtmosphereFixture(kind) {
  assert.ok(['scalar','cooperative','sky-scalar','sky-cooperative'].includes(kind));
  const sky=kind.startsWith('sky-');if(sky)kind=kind.slice(4);
  const h=await loadRayTransport('direct'),raw=h.ray,policy=h.window.EngineAtmosphereTransport;
  const current=createHistoricalRgbProvider(h);
  const cases=rgbAtmosphereCases;
  const common=`
struct Frame {atmosphereParams:vec4f,atmosphereColor:vec4f,sunDirIntensity:vec4f}
var<private> u:Frame;var<private> currentPath:f32;var<private> currentBlocked:f32;
@group(0) @binding(0) var<storage,read_write> output:array<vec4f>;
const BODY_ATMOSPHERE_THICKNESS=100000.;const BODY_ATMOSPHERE_SCALE_HEIGHT=8500.;const SURFACE_RAY_BIAS=.01;
fn uCamPos()->vec3f{return vec3f(0.,0.,10.);}fn uBodyCenter()->vec3f{return vec3f(0.);}
fn uGravityBodyRadius()->f32{return 6371000.;}
fn heightAboveGravityBody(pos:vec3f)->f32{return 0.;}
fn intersectGravityBody(ro:vec3f,rd:vec3f)->f32{return select(-1.,1.,rd.z<0.&&currentBlocked>.5);}
fn intersectGravityBodyShellRange(ro:vec3f,rd:vec3f,radius:f32)->vec2f{
  return vec2f(0.,select(2000.,currentPath,rd.z>0.));
}
fn setup(i:u32){
  let rows=array<vec4f,16>(${cases.map(c=>`vec4f(${c.path}.,${c.density},${c.air}.,${c.power}.)`).join(',')});
  let blocked=array<f32,16>(${cases.map(c=>c.blocked+'.').join(',')});
  let c=rows[i];currentPath=c.x;currentBlocked=blocked[i];
  u.atmosphereParams=vec4f(1.,0.,c.z,c.y);u.atmosphereColor=vec4f(1.,0.,0.,0.);
  u.sunDirIntensity=vec4f(0.,0.,-1.,c.w);
}
fn writeTransport(i:u32,scatter:vec3f,transmission:vec3f){
  output[i*4u]=vec4f(scatter,1.);output[i*4u+1u]=vec4f(transmission,1.);
  output[i*4u+2u]=vec4f(scatter+vec3f(.2,.4,.8)*transmission,1.);output[i*4u+3u]=vec4f(1.,0.,0.,1.);
}
${raw.createSolarUnitsWGSL()}
`;
  function source(rgb) {
    const skyProvider=rgb?current:raw;
    const helpers=sky?`
fn uSkyRotation()->f32{return 0.;}fn rotateY(rd:vec3f,a:f32)->vec3f{return rd;}
fn getStarField(rd:vec3f)->vec3f{return vec3f(.2,.4,.8);}
fn sunVisibilityFromCamera(rd:vec3f)->f32{return 0.;}
fn sunVisibilityFromScene(rd:vec3f)->f32{return 1.;}
fn uAperture()->f32{return .001;}fn uGlowStrength()->f32{return 0.;}
fn sunInCameraFrame(rd:vec3f)->f32{return 0.;}
fn orbitalRingSkyGlow(rd:vec3f,p:vec3f)->vec3f{return vec3f(0.);}
fn integrateClouds(rd:vec3f,t:f32)->vec4f{return vec4f(0.);}
`:'';
    if(kind==='scalar')return common+helpers+skyProvider.createRayAtmosphereWGSL()
      +(sky?skyProvider.createRaySkyWGSL():'')+`
@compute @workgroup_size(4) fn checkMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=16u){return;}setup(i);let a=integrateAtmosphereSegment(vec3f(0.,0.,1.),-1.,false);
  writeTransport(i,${rgb?'a.scatter,a.transmission':'a.rgb,vec3f(1.-a.a)'});${sky?'\n  output[i*4u+2u]=vec4f(getPrimarySkyColor(vec3f(0.,0.,1.)),1.);':''}
}`;
    const callbacks=`
fn atmosphereCooperativeQueryCount()->u32{return 16u;}
fn atmosphereCooperativeGroupWidth()->u32{return 4u;}
fn atmosphereCooperativeQueryAt(i:u32)->vec4f{setup(i);return vec4f(0.,0.,1.,-1.);}
fn atmosphereCooperativeStoreResult(i:u32,atmosphereLayer: vec4f){
  writeTransport(i,${rgb?'atmosphereLayer.scatter,atmosphereLayer.transmission':'atmosphereLayer.rgb,vec3f(1.-atmosphereLayer.a)'});${sky?`
  let od=opticalDepthToSun(uCamPos()+vec3f(0.,0.,SURFACE_RAY_BIAS),vec3f(0.,0.,-1.),6471000.,8500.);
  output[i*4u+2u]=vec4f(resolvedSky(vec3f(0.,0.,1.),atmosphereLayer,vec2f(-1.,od)),1.);`:''}
}
`;
    let code=common+helpers+raw.createAtmosphereQuadratureWGSL()
      +(sky?h.builder.functionRange(raw.createRayAtmosphereWGSL(),'opticalDepthToSun').text
        +skyProvider.createAtmosphereResolvedSkyWGSL('resolvedSky'):'')
      +callbacks+raw.createAtmosphereCooperativeEntryWGSL();
    if(rgb)code=policy.transform(code);
    return code.replace('fn atmosphereCooperativeMain(', 'fn checkMain(');
  }
  const expected=cases.flatMap(rgbAtmosphereReference);
  const compare=values=>values.length===expected.length&&values.every((v,i)=>Number.isFinite(v)
    &&Math.abs(v-expected[i])<=2e-6+Math.abs(expected[i])*3e-5);
  return {source:source(true),mutant:source(false),controlName:'scalar-opacity-control',expected,
    floatCount:expected.length,compare,workgroups:4,
    scope:'Canonical homogeneous scalar/cooperative quadrature against independent spectral Beer/source closed form; NOT host integration, original image, Metal, or game FPS'};
}

const [dawn,destination,child]=process.argv.slice(2);
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  if(child==='child') {
    await mkdir(destination);
    for(const kind of ['scalar','cooperative','sky-scalar','sky-cooperative']) {
      const target=join(destination,kind);await mkdir(target);
      await runNumericGpuFixture(resolve(dawn),target,await buildRgbAtmosphereFixture(kind));
    }
  }else{
    assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
      {deadlineMs:90000,onOutput(stream,data){logs[stream].push(data);}});
    for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
    await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}
