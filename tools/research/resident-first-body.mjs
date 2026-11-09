import {createResidentPrefixCertificateWGSL} from '../../shaders/webgpu/resident-prefix-certificate.mjs';

const once=(source,before,after)=>{
  if(source.split(before).length!==2)throw Error('Resident-first canonical source drift: '+before);
  return source.replace(before,after);
};

/** Candidate only. Return an already computed resident hit iff its entire
 * preceding segment is certified masked by ONE resident patch. Every other
 * case runs the unchanged global/sphere query and exact winner selection. */
export function createResidentFirstBodyWGSL({canonical,selector}={}){
  if(typeof canonical!=='string'||!selector?.functionRange)throw TypeError('Canonical and selector required');
  if(/\bresidentPrefix\w*|\bResidentPrefix\w*/.test(canonical))throw Error('Resident prefix namespace collision');
  const helper=createResidentPrefixCertificateWGSL()+`
fn residentPrefixBodyCovered(ro:vec3f,rd:vec3f,endT:f32)->bool{
  let atlas=terrainAtlasActive();var count=1;
  if(atlas){count=i32(terrainPatch[TERRAIN_DIR_PATCH_COUNT]+0.5);}
  for(var p=0;p<count;p++){
    var base=0;if(atlas){base=terrainAtlasPatchBase(p);}
    if(base<0){continue;}
    if(!terrainPatchPayloadOkAt(base)){continue;}
    let lo=vec2f(terrainReadAt(base,TERRAIN_HDR_MIN_X),terrainReadAt(base,TERRAIN_HDR_MIN_Z));
    let hi=vec2f(terrainReadAt(base,TERRAIN_HDR_MAX_X),terrainReadAt(base,TERRAIN_HDR_MAX_Z));
    if(residentPrefixCertificate(ro,rd,endT,terrainPatchOriginAt(base),terrainPatchEastAt(base),
      terrainPatchUpAt(base),terrainPatchSouthAt(base),lo,hi,uBodyCenter())){return true;}
  }
  return false;
}
`;
  let source=canonical;
  for(const name of ['intersectGravityBodyHit','intersectGravityBodyDistanceHit']){
    const original=selector.functionRange(canonical,name).text;
    if(!original.includes('globalReliefEnabled()')||!original.includes('gravityBodySphereRootMasked('))throw Error('Current global-relief body required');
    const terrain='  let terrainMinT = terrainExplicitRayMinT(ro);\n  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);\n';
    let replacement=once(original,terrain,'');
    replacement=once(replacement,'  if (uGravityBodyRadius() < 0.5) { return out; }\n',
      '  if (uGravityBodyRadius() < 0.5) { return out; }\n'+terrain+`
  if (terrain.x > terrainMinT && residentPrefixBodyCovered(ro,rd,terrain.x)) {
    out.t=terrain.x;out.isTerrain=1.0;out.normal=terrain.yzw;return out;
  }
`);
    source=once(source,original,replacement);
  }
  return source+'\n'+helper;
}
