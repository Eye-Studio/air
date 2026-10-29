import {buildBodyGeometryFixture} from './gravity-body-geometry-fixture.mjs';
import {scalarTerrainQueries,functionText} from './candidates/terrain-distance.mjs';

export function buildTerrainDistanceFixture(){
  const fixture=buildBodyGeometryFixture();
  const original=functionText(fixture.code,'intersectGravityBodyDistanceHit');
  let code=scalarTerrainQueries(fixture.code)+'\n'+original.replace(
    'fn intersectGravityBodyDistanceHit(','fn referenceGravityBodyDistanceHit(')
    +'\n'+functionText(fixture.code,'gravityBodyOccluded').replace(
      'fn gravityBodyOccluded(','fn referenceGravityBodyOccluded(');
  code=code.replace('let reference=intersectGravityBody(current.origin.xyz,current.direction.xyz)>0.;',
    'let reference=bitcast<u32>(referenceGravityBodyDistanceHit(current.origin.xyz,current.direction.xyz).t);')
    .replace('let candidate=gravityBodyOccluded(current.origin.xyz,current.direction.xyz);',
      'let candidate=bitcast<u32>(intersectGravityBody(current.origin.xyz,current.direction.xyz));')
    .replace('results[id.x]=vec4u(u32(reference),u32(candidate),1234u,id.x+1u);',
      `let blockedRef=referenceGravityBodyOccluded(current.origin.xyz,current.direction.xyz);
 let blockedNext=gravityBodyOccluded(current.origin.xyz,current.direction.xyz);
 results[id.x]=vec4u(reference,candidate,1234u+2u*u32(blockedRef)+u32(blockedNext),id.x+1u);`);
  const scenarios=[...fixture.scenarios];
  // Nonplanar slopes/ridges exercise both triangle normals, ties and v2 nearest selection.
  for(const input of fixture.scenarios.filter(x=>!x.label.endsWith('none'))){
    const terrain=[...input.terrain],bases=terrain[0]===2?[terrain[8],terrain[9]]:[0];
    for(const base of bases){
      const cells=terrain[base+2],count=cells+1;
      for(let z=0;z<count;z++)for(let x=0;x<count;x++)
        terrain[base+32+z*count+x]+=((x*7+z*3)%9)-4;
      const heights=terrain.slice(base+32,base+32+count*count);
      terrain[base+8]=Math.min(...heights);terrain[base+9]=Math.max(...heights);
    }
    scenarios.push({...input,label:input.label+'-ridges',terrain});
  }
  return {...fixture,code,scenarios,scope:'Bitwise distance agreement using actual shared sphere/global/mask/triangle solvers and synthetic flat/ridged v1/v2 packets; not full-scene performance.'};
}
