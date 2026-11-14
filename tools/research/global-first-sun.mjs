import {createHash} from 'node:crypto';

const pins=Object.freeze({
  intersectGravityBodyDistanceHit:'44fb40563cf447b2ed1171113503d87c406aa7660fae4a92eb1eaa49b8eef38c',
  opticalDepthToSun:'4e9d4429b5ced2c813c4e2887849a572568b18bf7611d1e4deb58f3e9bd3d00d',
  terrainExplicitRayMinT:'82bc4d5bbd6e4e0e60b8d882427098c5efc672d70631cf5ade459eeb2b76a455',
  intersectGravityBody:'d21c67da808849e27cdcc1b09d9bec9488452423f2b7b2442f3f517725f8a198',
});
function maskComments(source){
  let result='',depth=0,line=false;
  for(let i=0;i<source.length;i++){
    const c=source[i],pair=source.slice(i,i+2);
    if(line){if(c==='\n')line=false;result+=c==='\n'?'\n':' ';continue;}
    if(depth){
      if(pair==='/*'){depth++;result+='  ';i++;}
      else if(pair==='*/'){depth--;result+='  ';i++;}
      else result+=c==='\n'?'\n':' ';
      continue;
    }
    if(pair==='//'){line=true;result+='  ';i++;}
    else if(pair==='/*'){depth++;result+='  ';i++;}
    else result+=c;
  }
  if(depth)throw Error('Unclosed WGSL comment');return result;
}
function once(text,anchor,replacement){
  if(text.split(anchor).length!==2)throw Error('Global-first Sun anchor drift');
  return text.replace(anchor,replacement);
}

/** OFF Boolean Sun-query candidate. Nearest roots/normals are not equivalent.
 * The original field/marcher and all ordinary nearest-hit functions remain intact.
 */
export function buildGlobalFirstSunSource(source,functionRange){
  if(typeof source!=='string'||typeof functionRange!=='function')throw TypeError('WGSL source and function range required');
  const syntax=maskComments(source),ranges={};
  if(/\bglobalFirstSun\w*\b/.test(syntax))throw Error('Global-first Sun namespace collision');
  for(const [name,hash]of Object.entries(pins)){
    const declarations=[...syntax.matchAll(new RegExp('\\bfn\\s+'+name+'\\s*\\(','g'))];
    if(declarations.length!==1)throw Error('Unique canonical function required: '+name);
    const range=functionRange(source,name);
    if(!range||!Number.isSafeInteger(range.start)||!Number.isSafeInteger(range.end)
      ||range.start!==declarations[0].index||range.end<=range.start||range.end>source.length
      ||source.slice(range.start,range.end)!==range.text
      ||createHash('sha256').update(range.text).digest('hex')!==hash)
      throw Error('Global-first Sun canonical function drift: '+name);
    ranges[name]=range;
  }
  let helper=once(ranges.intersectGravityBodyDistanceHit.text,
    'fn intersectGravityBodyDistanceHit(', 'fn globalFirstSunOcclusionHit(');
  helper=once(helper,'  let terrainMinT = terrainExplicitRayMinT(ro);',
    '  if (sphereT > 0.0) { out.t = sphereT; return out; }\n  let terrainMinT = terrainExplicitRayMinT(ro);');
  const optical=ranges.opticalDepthToSun;
  const changed=once(optical.text,'intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir)',
    'globalFirstSunOcclusionHit(pos + up * SURFACE_RAY_BIAS, sunDir).t');
  return source.slice(0,optical.start)+changed+source.slice(optical.end)+'\n'+helper+'\n';
}
