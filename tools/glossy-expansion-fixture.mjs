import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function buildGlossyExpansionFixture() {
  const { builder, source, result, tileWGSL } = await loadRayTransport('glossy');
  const { builder: selector } = await loadRayTransport('glass');
  const graph = builder.createTiledGlossyTransport(result);
  const layouts = result.manifest.layouts;
  const raw = result.files['glossy-expand.wgsl'];
  const declarations = [...Object.keys(layouts), 'WaterSecondaryLeaf', 'WaterSecondaryExpansion']
    .map(name => raw.match(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`))?.[0] ?? (() => { throw Error(`Missing ${name}`); })()).join('\n');
  const constants = [...raw.matchAll(/const WATER_SEC_\w+[^;]*;/g)].map(m => m[0]).join('\n');
  const prelude = `${declarations}\n${constants}
struct FixtureParams { mode:f32, frame:u32, policy:u32, pad:u32 }
@group(0) @binding(0) var<storage,read_write> glossyStageRecords:array<GlossyContinuationPixel>;
@group(0) @binding(1) var gbufHit0:texture_2d<f32>;
@group(0) @binding(2) var<uniform> fixture:FixtureParams;
struct FixtureUniforms { flags0:vec4f, flags1:vec4f, params0:vec4f }
var<private> u:FixtureUniforms;
const waterSurface=array<f32,7>(0,0,0,0,0,0,1.333);
fn initFixture(){u=FixtureUniforms(vec4f(0,0,0,1),vec4f(1,fixture.mode,.7,0),vec4f(100,0,0,0));}
fn uResolution()->vec2f{return vec2f(textureDimensions(gbufHit0));}
fn proPixelCoord(gid:vec3u)->vec2i{return vec2i(gid.xy);}
fn proScreenUv(pixel:vec2i,dims:vec2u)->vec2f{return (vec2f(pixel)+.5)/vec2f(dims);}
fn proCameraRay(uv:vec2f,jitter:vec2f,time:f32)->vec3f{return vec3f(0,0,1);}
fn uCamPos()->vec3f{return vec3f(0);}
fn fixtureStaged(pixel:vec2i)->vec4f{return vec4f(vec2f(pixel)*.01,.3,7);}
fn loadPrimaryHit(pixel:vec2i)->Hit{
 var h:Hit;let id=u32(pixel.y)*textureDimensions(gbufHit0).x+u32(pixel.x)+fixture.frame*7u;
 h.t=1.0+f32(id);h.normal=vec3f(0,1,0);h.reflectivity=.7;
 h.roughness=select(select(.1,.3,id%3u==1u),.47,id%3u==2u);
 if(id%17u==0u){h.isRing=1;}if(id%19u==0u){h.t=-1;}
 if(id%23u==0u){h.roughness=.01;}return h;
}
fn traceScene(ro:vec3f,rd:vec3f)->Hit{
 var h:Hit;let id=u32(round(ro.z))-1u+fixture.frame*7u;
 let distances=array<f32,8>(-1,0,.4,5,74.9,75.1,110.1,95);
 h.t=distances[id%8u]+abs(rd.x)*.03;h.emission=select(0.0,2.0,id%3u==0u);
 h.color=abs(rd)+abs(ro)*.01;h.uv=rd.xy;h.sphereId=f32(id);
 h.isWater=select(0.0,1.0,id%5u>=2u);h.normal=vec3f(0,0,-1);
 if(id%5u==3u){h.normal=vec3f(0,0,1);}
 if(id%5u==4u){h.normal=normalize(vec3f(1,0,.1));}
 return h;
}
fn traceWaterSecondaryGeometry(pos:vec3f,direction:vec3f,inWater:bool)->WaterSecondaryExpansion{
 var e:WaterSecondaryExpansion;
 for(var i=0u;i<2u;i++){
  e.leaves[i].ro=pos+direction*.001*f32(i);e.leaves[i].rd=direction;
  var h:Hit;h.t=select(-1.0,3.0,i==0u);h.color=abs(direction);h.normal=vec3f(0,1,0);
  e.leaves[i].hit=h;e.leaves[i].waterPath=select(0.0,2.0,inWater)+f32(i);
  e.leaves[i].weight=select(.25,.75,i==0u);
  e.leaves[i].status=select(WATER_SEC_SKY,WATER_SEC_OPAQUE,i==0u);
 }return e;
}
${tileWGSL.replace('@group(2) @binding(1)', '@group(0) @binding(3)')}
`;
  const helpers = ['hash', 'blurDisk3', 'reflectionMixFactor'].map(name => builder.functionRange(source, name).text).join('\n')
    + '\n' + builder.functionRange(result.files['glossy-prepare.wgsl'], 'glossyStagePrepare').text
    + '\n' + ['glossyPackWaterLeaf','glossyExpandSample','glossyStageExpand']
      .map(name=>builder.functionRange(result.helpersWGSL,name).text).join('\n')
    + '\n' + builder.functionRange(result.files['glossy-center.wgsl'], 'glossyTraceSample').text;
  const module = main => selector.selectStageModuleSource(prelude + helpers + '\n@compute @workgroup_size(8,8)\n'
    + main.replace('{', '{\n initFixture();'), 'glossyMain');
  const stages = ['prepare', 'center', 'rays', 'expand'];
  const shaders = stages.map(stage => module(builder.functionRange(graph.files[`glossy-${stage}.wgsl`], 'glossyMain').text
    .replace('textureLoad(fxTemp, pixel)', 'fixtureStaged(pixel)')));
  const guard = `let pixel=glassTilePixel(gid);let dims=textureDimensions(gbufHit0);
 if(u32(pixel.x)>=dims.x||u32(pixel.y)>=dims.y){return;}
 let recordIndex=glassTileRecordIndex(gid);if(recordIndex>=arrayLength(&glossyStageRecords)){return;}`;
  shaders.push(module(`fn glossyMain(@builtin(global_invocation_id) gid:vec3u){${guard}
 if(glossyStageRecords[recordIndex].isGlossy>.5&&glossyStageRecords[recordIndex].base.applyReflection>.5){
 glossyStageRecords[recordIndex]=glossyStageExpand(glossyStageRecords[recordIndex]);}}`));
  // Explicit helper-domain cases supplement ordinary prepare, without altering its entry.
  shaders.push(module(`fn glossyMain(@builtin(global_invocation_id) gid:vec3u){${guard}
 if(fixture.policy==1u){
 glossyStageRecords[recordIndex].base.initialSamples=f32((u32(pixel.x)+u32(pixel.y)*dims.x)%6u);
 glossyStageRecords[recordIndex].base.initialBlur=select(.1,0.0,(u32(pixel.x)+u32(pixel.y)*dims.x)%6u==0u);
 }}`));
  // Semantic word offsets exclude WGSL alignment padding, which has no defined value.
  const words = (type, base = 0) => layouts[type].members.flatMap(m => {
    if(layouts[m.type])return words(m.type,base+m.offset);
    const a=m.type.match(/^array<([^,]+),\s*(\d+)>$/);
    if(a)return Array.from({length:+a[2]},(_,i)=>words(a[1],base+m.offset+i*layouts[a[1]].stride)).flat();
    const n=m.type==='f32'?1:Number(m.type.match(/vec(\d)/)?.[1]);
    if(!n)throw Error(`Unsupported field ${m.type}`);
    return Array.from({length:n},(_,i)=>(base+m.offset)/4+i);
  });
  return { shaders, stages:[...stages,'serial','policy'], dispatchZ:[1,1,5,6,1,1],
    layouts, semanticWords:words('GlossyContinuationPixel'), stride:result.manifest.bytesPerPixel,
    width:13,height:5,tileWidth:4,tileHeight:2,
    cases:[1,2].flatMap(mode=>[0,1].flatMap(policy=>[0,1,2].map(frame=>({mode,policy,frame})))),
    scope:'Actual tiled prepare/center/rays/expand bodies versus retained serial glossyStageExpand; production ABI, sampling and water Fresnel policy. Deterministic scene/secondary-water geometry stubs; no shading, image or performance acceptance. policy=1 explicitly seeds helper-domain initialSamples 0..5/zero blur; policy=0 uses ordinary prepare.' };
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  if(!process.argv[2])throw Error('Fresh JSON output path required');
  writeFileSync(process.argv[2],JSON.stringify(await buildGlossyExpansionFixture()),{flag:'wx'});
}
