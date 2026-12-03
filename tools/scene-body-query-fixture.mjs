import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function buildSceneBodyQueryFixture() {
  const { ray, builder } = await loadRayTransport('glass');
  const baseline=JSON.parse(fs.readFileSync(new URL('../tests/fixtures/scene-body-query-baseline.json',import.meta.url),'utf8'));
  const fn = (source,name) => builder.functionRange(source,name).text;
  const struct = (source,name) => {
    const match=source.match(new RegExp(`struct ${name}\\s*\\{[^}]+\\}[;]?`));
    if(!match)throw Error('Missing actual struct '+name);
    return match[0];
  };
  const header=ray.createRayHeaderWGSL({maxSpheres:1});
  const common=[...['Hit','Sphere','BoxPrim','LineLightPrim'].map(name=>struct(header,name)),fn(header,'makeHit')].join('\n')+`
struct ProbeCase { roots: vec4f, flags: vec4f, }
struct Frame { terrainTile: vec4f, renderParams: vec4f, flags0: vec4f, flags1: vec4f, }
struct GravityBodyHit { t: f32, normal: vec3f, isTerrain: f32, }
@group(0) @binding(0) var<storage,read> cases: array<ProbeCase>;
@group(0) @binding(1) var<storage,read_write> results: array<f32>;
var<private> current: ProbeCase;
var<private> u: Frame;
var<private> spheres: array<Sphere,1>;
var<private> boxes: array<BoxPrim,1>;
var<private> lineLights: array<LineLightPrim,1>;
var<private> waterSurface: array<f32,8>;
var<private> normalCalls: u32;
var<private> scalarCalls: u32;
fn sphereCount()->i32 { return select(0,1,current.roots.z>0.0); }
fn boxCount()->i32 { return 0; }
fn lineLightCount()->i32 { return 0; }
fn uLineLightDrawGeometry()->f32 { return 0.0; }
fn uCharacterPrimaryVisible()->f32 { return current.flags.y; }
fn uGravityBodyRadius()->f32 { return current.roots.x; }
fn uBodyCenter()->vec3f { return vec3f(0.0); }
fn uCamPos()->vec3f { return vec3f(0.0,10.0,0.0); }
fn uFov()->f32 { return 70.0; }
fn uResolution()->vec2f { return vec2f(64.0); }
fn uUseLabMaterials()->f32 { return 0.0; }
fn intersectSphere(ro:vec3f,rd:vec3f,c:vec3f,r:f32)->f32 { return current.roots.z; }
fn intersectBox(ro:vec3f,rd:vec3f,b:BoxPrim)->Hit { return makeHit(); }
fn applyLabBoxMaterial(hit:ptr<function,Hit>,p:vec3f,b:BoxPrim) {}
fn intersectLineLight(ro:vec3f,rd:vec3f,b:LineLightPrim)->Hit { return makeHit(); }
fn traceCharacter(ro:vec3f,rd:vec3f)->Hit { var hit=makeHit();hit.t=0.125;hit.isCharacter=1.0;return hit; }
fn intersectOrbitalHoops(ro:vec3f,rd:vec3f)->f32 { return -1.0; }
fn intersectOrbitalTube(ro:vec3f,rd:vec3f)->f32 { return -1.0; }
fn orbitalHoopNormalAt(p:vec3f,d:vec3f)->vec3f { return vec3f(0.0,1.0,0.0); }
fn orbitalTubeNormalAt(p:vec3f,d:vec3f)->vec3f { return vec3f(0.0,1.0,0.0); }
fn probeBodyRoot()->f32 { return select(current.roots.y,-1.0,current.roots.x<0.5); }
fn intersectGravityBodyHit(ro:vec3f,rd:vec3f)->GravityBodyHit {
  normalCalls=normalCalls+1u;
  return GravityBodyHit(probeBodyRoot(),vec3f(0.0,1.0,0.0),current.flags.z);
}
fn intersectGravityBody(ro:vec3f,rd:vec3f)->f32 { scalarCalls=scalarCalls+1u;return probeBodyRoot(); }
fn intersectWaterSurface(ro:vec3f,rd:vec3f)->vec4f { return vec4f(current.roots.w,0.0,1.0,0.0); }
fn insideOrbitalTube(p:vec3f)->bool { return current.flags.x>0.5; }
fn glassShadeLeg(ro:vec3f,rd:vec3f,hit:Hit,path:f32,full:f32,shaded:f32,policy:f32,atm:f32)->vec3f {
  return vec3f(hit.t+path,ro.y+rd.y+policy,full+shaded+atm);
}
fn glassSpecularGlint(rd:vec3f,n:vec3f,r:f32)->vec3f { return vec3f(0.0); }
fn orbitalTubeHoopGlow(p:vec3f,cam:vec3f,n:vec3f)->vec3f { return vec3f(0.0); }
fn writeHit(base:u32,hit:Hit) {
  results[base]=hit.t;
  results[base+1u]=hit.normal.x;results[base+2u]=hit.normal.y;results[base+3u]=hit.normal.z;
  results[base+4u]=hit.color.x;results[base+5u]=hit.color.y;results[base+6u]=hit.color.z;
  results[base+7u]=hit.reflectivity;results[base+8u]=hit.roughness;results[base+9u]=hit.emission;
  results[base+10u]=hit.isGravityBody;results[base+11u]=hit.isCharacter;results[base+12u]=hit.isRing;
  results[base+13u]=hit.isWater;results[base+14u]=hit.uv.x;results[base+15u]=hit.uv.y;results[base+16u]=hit.sphereId;
}
`;
  const make = (scene,shade,cached) => common+'\n'+[
    `fn sampleGroundTexture(n:vec3f,f:f32${cached?',rd:vec3f':''})->vec3f { return vec3f(0.3,0.4,0.5); }`,
    ...(cached?[struct(scene,'SceneTraceResult')]:[]),
    ...((cached?['traceOpaqueSceneResult','traceOpaqueSceneEx','traceSceneResult','traceSceneEx']
      :['traceOpaqueSceneEx','traceSceneEx']).map(name=>fn(scene,name))),
    struct(shade,'GlassTransmissionLeg'),
    ...['resolveSceneHit','glassFresnel','glassTransmissionPrepare','composeGlassColor'].map(name=>fn(shade,name)),
  ].join('\n')+`
@compute @workgroup_size(64) fn bodyQueryMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.x>=arrayLength(&cases)){return;}
  current=cases[gid.x];normalCalls=0u;scalarCalls=0u;
  u.flags0=vec4f(0.0,0.0,0.0,1.0);u.flags1=vec4f(0.0,0.0,1.0,0.0);
  u.renderParams=vec4f(1.0);waterSurface[5]=0.1;
  spheres[0].colorReflectivity=vec4f(0.2,0.4,0.6,0.5);spheres[0].roughnessEmission=vec4f(0.2,0.0,0.0,0.0);
  var wall=makeHit();wall.t=2.0;wall.normal=vec3f(0.0,1.0,0.0);wall.reflectivity=0.08;wall.roughness=0.1;wall.isRing=1.0;
  let ro=vec3f(0.0,10.0,0.0);let rd=vec3f(0.0,-1.0,0.0);let base=gid.x*64u;
  let prep=glassTransmissionPrepare(ro,rd,wall);
  writeHit(base,prep.behind);
  results[base+17u]=prep.exitRo.x;results[base+18u]=prep.exitRo.y;results[base+19u]=prep.exitRo.z;
  results[base+20u]=prep.exitDir.x;results[base+21u]=prep.exitDir.y;results[base+22u]=prep.exitDir.z;
  results[base+23u]=prep.pathBehind;results[base+24u]=prep.transAcc;results[base+25u]=prep.behindDist;
  let color=composeGlassColor(ro,rd,wall);
  results[base+26u]=color.x;results[base+27u]=color.y;results[base+28u]=color.z;results[base+29u]=color.w;
  writeHit(base+30u,traceSceneEx(ro,rd,1.0));
  results[base+60u]=f32(normalCalls);results[base+61u]=f32(scalarCalls);
}
`;
  const reference=make(baseline.scene,baseline.shading,false);
  const candidate=make(ray.createRaySceneWGSL(),ray.createRayShadingWGSL(),true);
  const poison=candidate.replace('return SceneTraceResult(hit, tBody);','return SceneTraceResult(hit, 0.0);');
  if(poison===candidate)throw Error('Missing certificate poison anchor');
  const cases=[];
  for(const radius of [0,.49,.5,.75,1,1.0001,10,6371000])for(const body of [-1,0,.005,.01,1,1000])
    for(const object of [-1,.5])for(const water of [-1,.25])for(const inside of [0,1]) {
      cases.push([radius,body,object,water,inside,0,1,0]);
    }
  for(const body of [-1,1,1000])cases.push([6371000,body,-1,-1,0,1,0,0]);
  return {reference,candidate,poison,cases,baseline:baseline.revision,
    scope:'Actual opaque/water tracing, glass preparation/composition and Hit packing with controlled external roots/material helpers. All result fields/counters and small-radius counterexample; NOT real DEM visibility, image, startup or FPS acceptance.'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const fixture=await buildSceneBodyQueryFixture();
  if(process.argv.includes('--stage')){
    fs.mkdirSync('dist/tests',{recursive:true});
    fs.writeFileSync('dist/tests/scene-body-query-fixture.json',JSON.stringify(fixture));
    fs.copyFileSync('tests/scene-body-query-gpu.html','dist/tests/scene-body-query-gpu.html');
    console.log(JSON.stringify({staged:true,cases:fixture.cases.length,defaultsChanged:true}));
  }else console.log(JSON.stringify(fixture));
}
