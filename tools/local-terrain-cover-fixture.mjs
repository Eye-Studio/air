import {buildTerrainDistanceFixture} from './terrain-distance-fixture.mjs';
import {buildBodyGeometryFixture} from './gravity-body-geometry-fixture.mjs';
import {installLocalTerrainCover} from './candidates/local-terrain-cover.mjs';
import {functionText} from './candidates/terrain-distance.mjs';

export function buildLocalCoverFixture({adversarial=false}={}){
 const base=buildBodyGeometryFixture(),expanded=buildTerrainDistanceFixture();
 const reference=functionText(base.code,'intersectGravityBodyDistanceHit');
 let code=installLocalTerrainCover(base.code)+'\n'+reference.replace(
  'fn intersectGravityBodyDistanceHit(','fn referenceGravityBodyDistanceHit(');
 // Count actual expensive shell searches, not a duplicate CPU certificate oracle.
 code='var<private> bodySearches:u32;\n'+code.replace(
  'fn intersectGravityBodyShellRange(ro: vec3f, rd: vec3f, radius: f32) -> vec2f {',
  'fn intersectGravityBodyShellRange(ro: vec3f, rd: vec3f, radius: f32) -> vec2f {\n bodySearches++;');
 const before=`let reference=intersectGravityBody(current.origin.xyz,current.direction.xyz)>0.;
 let candidate=gravityBodyOccluded(current.origin.xyz,current.direction.xyz);
 results[id.x]=vec4u(u32(reference),u32(candidate),1234u,id.x+1u);`;
 const after=`bodySearches=0u;
 let reference=referenceGravityBodyDistanceHit(current.origin.xyz,current.direction.xyz).t;
 let originalSearches=bodySearches;
 bodySearches=0u;
 let candidate=intersectGravityBody(current.origin.xyz,current.direction.xyz);
 let candidateSearches=bodySearches;
 results[2u*id.x]=vec4u(bitcast<u32>(reference),bitcast<u32>(candidate),1234u,id.x+1u);
 results[2u*id.x+1u]=vec4u(originalSearches,candidateSearches,4321u,id.x+1u);`;
 if(code.split(before).length!==2)throw Error('Cover fixture main changed');
 code=code.replace(before,after);
 if(adversarial){
  for(const input of expanded.scenarios.filter(x=>x.label==='sphere-peak'||x.label==='global-peak')){
   const terrain=[...input.terrain],angle=Math.PI/12,c=Math.fround(Math.cos(angle)),s=Math.fround(Math.sin(angle));
   terrain.splice(13,9,c,s,0,-s,c,0,0,0,1);
   expanded.scenarios.push({...input,label:input.label+'-rotated',terrain});
   const opposite=[...input.terrain];opposite.splice(13,9,1,0,0,0,-1,0,0,0,-1);
   expanded.scenarios.push({...input,label:input.label+'-opposite-hemisphere',terrain:opposite});
  }
  for(const input of expanded.scenarios.filter(x=>x.label==='sphere-atlas'||x.label==='global-atlas')){
   const terrain=[...input.terrain];terrain[terrain[8]+10]=-192;terrain[terrain[9]+10]=192;
   expanded.scenarios.push({...input,label:input.label+'-gap',terrain});
  }
  const cases=expanded.cases.slice(0,-2);
  for(const x of [-64.0001,-64,-63.9999,63.9999,64,64.0001,1e7,1e9])
   for(const dir of [[0,-1,0],[-.25,-1,0],[.25,-1,0]])
    cases.push([x,100,0,Math.hypot(x,6371100)-6371000,...dir,0]);
  expanded.cases=[...cases,...expanded.cases.slice(-2)];
 }
 return {...expanded,code,scope:'Actual geometry root agreement and executed body-search counts; synthetic packets, not full-scene image/FPS.'};
}
