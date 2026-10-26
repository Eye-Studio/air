import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { buildLeafLightingFixture } from './leaf-lighting-fixture.mjs';

export async function buildSplitLightingFixture(kind) {
  const base = await buildLeafLightingFixture(kind);
  const { builder, result, lightingBuilder, ray } = await loadRayTransport(kind);
  let split = lightingBuilder.splitLightingStage(result, kind);
  if(kind==='direct')split=lightingBuilder.splitSolarVisibility(split,kind);
  const glass = kind === 'glass';
  const title = kind[0].toUpperCase()+kind.slice(1), layouts = result.manifest.layouts;
  const pixel = title+'ContinuationPixel', parent = title+'ContinuationParent', leaf = title+'ContinuationLeaf';
  const offset = (type, name) => layouts[type].members.find(x=>x.name===name).offset;
  const initial = new Uint32Array(base.initial), floats = new Float32Array(initial.buffer), colorWords=[], visibilityWords=[];
  const set=(at,value)=>{floats[at/4]=value;};
  for(let id=0;id<base.witnesses.length;id++) {
    if(!base.witnesses[id])continue;
    const i=Math.floor(id/base.slots), lane=id%base.slots, leg=glass?Math.floor(lane/4):0;
    const at=i*base.stride+offset(pixel,glass?'parents':'parent')+leg*layouts[parent].stride
      +offset(parent,'leaves')+(lane%4)*layouts[leaf].stride;
    const hit=at+offset(leaf,'hit');
    if(kind==='direct')visibilityWords.push((at+offset(leaf,'solarVisibility'))/4);
    for(const [name,value]of [['t',id%7===0?-1:id%2?2000:2],['emission',id%5===0?2:0],
      ['isGravityBody',id%3===0?1:0],['isCharacter',id%4===0?1:0]])set(hit+offset('Hit',name),value);
    for(let c=0;c<3;c++) {
      set(at+offset(leaf,'ro')+c*4,0);set(at+offset(leaf,'rd')+c*4,c===2?1:0);
      set(hit+offset('Hit','normal')+c*4,c===1?(id%2?-1:1):0);
      colorWords.push((at+offset(leaf,'color'))/4+c);
    }
    set(at+offset(leaf,'waterPath'),.3+id%4);
    set(at+offset(leaf,'status'),id%3===0?1:id%3===1?2:3);
    if(kind!=='direct'){
      set(at+offset(leaf,'useShaded'),id%3?1:0);
      set(at+offset(leaf,glass?'fullShade':'useApprox'),id%2);
    }
  }
  const raw=result.files[`${kind}-lighting.wgsl`];
  const declarations=Object.keys(layouts).map(name=>raw.match(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`))[0]).join('\n');
  const constants=[...raw.matchAll(/const WATER_SEC_\w+[^;]*;/g)].map(m=>m[0]).join('\n');
  const prelude=`${declarations}\n${constants}\n${ray.createSolarUnitsWGSL()}
struct FixtureUniforms { flags1:vec4f, flags2:vec4f, playerLightPosIntensity:vec4f, playerLightColor:vec4f, sunDirIntensity:vec4f, atmosphereParams:vec4f }
const u=FixtureUniforms(vec4f(0,0,.65,0),vec4f(2,0,0,0),vec4f(1,2,5,2),vec4f(.7,.8,.9,0),vec4f(0,1,.1,3),vec4f(1,0,1,0));
@group(0) @binding(0) var<storage,read_write> ${kind}StageRecords:array<${pixel}>;
@group(0) @binding(1) var gbufHit0:texture_2d<f32>;
fn proPixelCoord(gid:vec3u)->vec2i{return vec2i(gid.xy);}
fn getSkyColor(rd:vec3f)->vec3f{return vec3f(.1,.2,.3);}
fn waterAttenuation(path:f32)->vec3f{return exp(-max(path,0.0)*vec3f(.1,.2,.3));}
fn heightAboveGravityBody(pos:vec3f)->f32{return pos.y;}
fn uUseLabMaterials()->f32{return 1.0;}
fn uCameraHeight()->f32{return 200000.0;}
fn headlampSpotFactor(pos:vec3f)->f32{return .8;}
fn headlampShadow(pos:vec3f,n:vec3f)->f32{return .4;}
fn lineLightCount()->i32{return 1;}
fn shadeLineLights(pos:vec3f,n:vec3f,c:vec3f,shadows:f32)->vec3f{return c*.2*select(1.0,.5,shadows>.5);}
fn softSunDiffuse(c:f32)->f32{return max(c,0.0);}
fn directionalShadow(pos:vec3f,n:vec3f,s:vec3f,g:f32)->f32{return .3;}
fn cloudOpticalDepth(pos:vec3f,s:vec3f,t:f32)->f32{return 5.0;}
fn sunAtmosphereColor(pos:vec3f)->vec3f{return vec3f(.7,.8,.9);}
fn sampleNightTexture(n:vec3f)->vec3f{return vec3f(.1,.2,.3);}
`;
  const sources=[raw,split.files[`${kind}-lighting.wgsl`],
    ...(kind==='direct'?[split.files['direct-solar-visibility.wgsl']]:[]),split.files[`${kind}-solar-lighting.wgsl`]];
  const shaders=sources.map((source,index)=>{
    const names=index===0?['shadeInternal',glass?'glassOpaqueShade':null,glass?'continuationLight':`${kind}LightLeaf`]
      :index===1?['shadeLocalInternal',glass?'glassOpaqueShade':null,glass?'continuationLight':`${kind}LightLeaf`]
      :kind==='direct'&&index===2?['shadeSolarVisibility','directSolarVisibilityLight']
      :['shadeSolarInternal',glass?'glassSolarShade':null,glass?'continuationSolarLight':`${kind}SolarLight`];
    return prelude+names.filter(Boolean).map(name=>builder.functionRange(source,name).text).join('\n')
      +'\n@compute @workgroup_size(8,8)\n'+builder.functionRange(source,`${kind}Main`).text;
  });
  return {kind,shaders,entry:`${kind}Main`,count:base.count,lanes:base.lanes,initial:[...initial],colorWords,visibilityWords,
    sequences:kind==='direct'?[[0],[1,2,3],[1,2],[1,3]]:[[0],[1,2],[1]],
    scope:'Actual shade/leaf math with deterministic external lighting/visibility inputs; baseline versus two dispatches, not real shadow geometry or full scene equivalence.'};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  if(!process.argv[2])throw Error('Fresh output path required');
  writeFileSync(process.argv[2],JSON.stringify(await Promise.all(['direct','glass','specular'].map(buildSplitLightingFixture))),{flag:'wx'});
}
