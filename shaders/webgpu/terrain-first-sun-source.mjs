import {createHash} from 'node:crypto';

const pins={intersectGravityBodyDistanceHit:'44fb40563cf447b2ed1171113503d87c406aa7660fae4a92eb1eaa49b8eef38c',
  opticalDepthToSun:'4e9d4429b5ced2c813c4e2887849a572568b18bf7611d1e4deb58f3e9bd3d00d',
  integrateAtmosphereSegmentBounded:'09c299a48f87ed65539ee7aa2b4ecaf059bc99cc3e7712f163c0a910da66c8f3'};
function masked(source){
  let result='',depth=0,line=false;
  for(let i=0;i<source.length;i++){
    const pair=source.slice(i,i+2),c=source[i];
    if(line){if(c==='\n')line=false;result+=c==='\n'?'\n':' ';continue;}
    if(pair==='/*'){depth++;result+='  ';i++;continue;}
    if(depth){if(pair==='*/'){depth--;result+='  ';i++;}else result+=c==='\n'?'\n':' ';continue;}
    if(pair==='//'){line=true;result+='  ';i++;continue;}result+=c;
  }
  if(depth)throw Error('Unclosed WGSL comment');return result;
}
function once(source,anchor,replacement){if(source.split(anchor).length!==2)throw Error('Terrain-first Sun anchor drift');return source.replace(anchor,replacement);}

/** OFF QA source transform. Boolean occlusion only, NOT nearest-root equivalence.
 * Immutable scene resources required; no producer, detail, cap or field changes.
 * Only opticalDepthToSun and the bounded integrator's Boolean Sun query change.
 */
export function buildTerrainFirstSunSource(source,functionRange){
  if(typeof source!=='string'||typeof functionRange!=='function')throw TypeError('WGSL and functionRange required');
  const syntax=masked(source);if(/\bterrainFirstSun\w*\b/.test(syntax))throw Error('Terrain-first Sun namespace collision');
  const ranges={};
  for(const [name,pin]of Object.entries(pins)){
    const matches=[...syntax.matchAll(new RegExp('\\bfn\\s+'+name+'\\s*\\(','g'))];
    if(matches.length!==1)throw Error('Unique canonical function required: '+name);
    const range=functionRange(source,name);
    if(!range||range.start!==matches[0].index||source.slice(range.start,range.end)!==range.text
      ||createHash('sha256').update(range.text).digest('hex')!==pin)throw Error('Terrain-first Sun canonical function drift: '+name);
    ranges[name]=range;
  }
  const body=ranges.intersectGravityBodyDistanceHit.text;
  const begin='  var sphereT = -1.0;',end='  let terrainMinT = terrainExplicitRayMinT(ro);';
  if(body.split(begin).length!==2||body.split(end).length!==2)throw Error('Terrain-first Sun block drift');
  const middle=body.slice(body.indexOf(begin),body.indexOf(end));
  const local=`  let terrainMinT = terrainExplicitRayMinT(ro);
  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);
`;
  if(body.split(local).length!==2)throw Error('Terrain-first Sun local query drift');
  const helper=`
fn terrainFirstSunBlocked(ro: vec3f, rd: vec3f) -> bool {
  if (uGravityBodyRadius() < 0.5) { return false; }
${local}  if (terrain.x > terrainMinT) { return true; }
${middle}  return sphereT > 0.0;
}
`;
  const optical=ranges.opticalDepthToSun;
  const changed=once(optical.text,'intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir)',
    'select(-1.0, 1.0, terrainFirstSunBlocked(pos + up * SURFACE_RAY_BIAS, sunDir))');
  const bounded=ranges.integrateAtmosphereSegmentBounded;
  const boundedChanged=once(bounded.text,'!(intersectGravityBody(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir) > 0.0)',
    '!terrainFirstSunBlocked(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir)');
  let result=source;
  for(const edit of [{...optical,text:changed},{...bounded,text:boundedChanged}].sort((a,b)=>b.start-a.start))
    result=result.slice(0,edit.start)+edit.text+result.slice(edit.end);
  return result+helper;
}
