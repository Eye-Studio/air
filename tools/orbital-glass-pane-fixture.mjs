import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {orbitalGlassPaneWGSL} from '../shaders/webgpu/orbital-glass-pane.mjs';
import {referenceDielectricInterface as optical} from './dielectric-interface-reference.mjs';
import {referenceOrbitalShellBoundary as boundary} from './orbital-shell-reference.mjs';

export function orbitalGlassPaneCases() {
  const cases=[];
  for(const feature of [1,2])for(const phi of [0,Math.PI/2])for(const angle of [0,.6,1.3]) {
    const radius=Math.fround(feature===1?125:Math.fround(125)+Math.fround(.08));
    const point=[radius*Math.cos(phi),radius*Math.sin(phi),0].map(Math.fround);
    const direction=[Math.cos(phi)*Math.cos(angle)*(feature===1?1:-1),
      Math.sin(phi)*Math.cos(angle)*(feature===1?1:-1),Math.sin(angle)].map(Math.fround);
    const length=Math.hypot(...point),gradient=point.map(x=>x/length);
    const entry=optical({direction,normal:gradient.map(x=>x*(feature===1?-1:1)),etaIncident:1,etaTransmitted:1.5});
    const next=3-feature,nextRadius=Math.fround(next===1?125:Math.fround(125)+Math.fround(.08));
    const hit=boundary({origin:point,direction:entry.transmitted,majorRadius:6571000,radius:nextRadius,
      feature:next===1?'inner':'outer',tMin:0,tMax:.5});
    if(!hit)throw Error('Independent pane root missing');
    const exit=optical({direction:entry.transmitted,normal:hit.normal.map(x=>-x),etaIncident:1.5,etaTransmitted:1});
    cases.push({name:`${feature}/${phi===0?'radial':'pole'}/${angle}`,point,direction,feature,entry,exit,hit,next,
      reflected:entry.fresnel,transmitted:entry.transmittance*exit.transmittance,pending:entry.transmittance*exit.fresnel});
  }
  return cases;
}

export function buildOrbitalGlassPaneFixture({negative=false}={}) {
  const inputs=[],expected=[],names=[];
  for(const c of orbitalGlassPaneCases())for(let kind=0;kind<5;kind++) {
    const value=kind===0?[1,c.reflected,c.transmitted,c.pending]
      :kind===1?[...c.entry.reflected,c.hit.t*.01]
      :kind===2?[...(c.exit.transmitted??[0,0,0]),c.next]
      :kind===3?[...c.exit.reflected,1]:[...c.hit.point.map(x=>x*.01),1];
    const row=Array(88).fill(0);row.splice(0,20,...c.point,.001,...c.direction,c.feature,
      6571000,125,Math.fround(.08),1,1.5,kind,0,0,...value);
    inputs.push(...row.map(Math.fround));expected.push(value);names.push(`${c.name}/${kind}`);
  }
  const source=negative?orbitalGlassPaneWGSL.replace('result.pendingFlux = entry.transmittance * exit.fresnel;',
    'result.pendingFlux = 0.0;'):orbitalGlassPaneWGSL;
  if(negative&&source===orbitalGlassPaneWGSL)throw Error('Pending flux negative missing');
  const shader=`
struct Case { p:vec4f,d:vec4f,geometry:vec4f,params:vec4f,expected:vec4f,pad:array<vec4f,17>, }
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> scratch:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
${source}
@compute @workgroup_size(64) fn seed() {}
@compute @workgroup_size(64) fn expand() {}
@compute @workgroup_size(64) fn lighting() {}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&cases)){return;}outputs[2u*id.x]=cases[id.x].expected;
}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) id:vec3u) {
  if(id.x>=arrayLength(&cases)){return;}let c=cases[id.x];
  let h=orbitalGlassPane(c.p.xyz,c.d.xyz,u32(c.d.w),c.geometry.x,c.geometry.y,c.geometry.z,c.p.w,c.geometry.w,c.params.x);
  var value=vec4f(f32(h.status),h.reflectedFlux,h.transmittedFlux,h.pendingFlux);
  if(c.params.y==1.0){value=vec4f(h.reflected,h.glassDistance*.01);}
  if(c.params.y==2.0){value=vec4f(h.transmitted,f32(h.exitFeature));}
  if(c.params.y==3.0){value=vec4f(h.pendingDirection,f32(h.pendingMedium));}
  if(c.params.y==4.0){value=vec4f(h.exitPoint*.01,h.reflectedFlux+h.transmittedFlux+h.pendingFlux);}
  outputs[2u*id.x+1u]=value;
}`;
  return {format:'direct-continuation-probe-v2',input_stride:352,record_stride:816,shader,inputs,expected,names,negative};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const [output,flag,...extra]=process.argv.slice(2);
  if(!output||extra.length||(flag&&flag!=='--drop-pending-negative'))throw Error('Usage: orbital-glass-pane-fixture.mjs <fresh.json> [--drop-pending-negative]');
  const f=buildOrbitalGlassPaneFixture({negative:!!flag});writeFileSync(resolve(output),JSON.stringify(f),{flag:'wx'});
  console.log(JSON.stringify({cases:f.names.length,negative:f.negative}));
}


