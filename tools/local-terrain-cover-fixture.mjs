import {buildTerrainDistanceFixture} from './terrain-distance-fixture.mjs';
import {buildBodyGeometryFixture} from './gravity-body-geometry-fixture.mjs';
import {installLocalTerrainCover} from './candidates/local-terrain-cover.mjs';
import {functionText} from './candidates/terrain-distance.mjs';

export function buildLocalCoverFixture(){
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
 return {...expanded,code,scope:'Actual geometry root agreement and executed body-search counts; synthetic packets, not full-scene image/FPS.'};
}
