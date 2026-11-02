/** Same-frame, unmixed HDR radiance only. Invalid or uncertified pixels require
 * a native-rate trace; this module never supplies a finished scene image. */
export const SPECULAR_RECONSTRUCTION_ABI = Object.freeze({
  uniformBytes:64,entryPoint:'reconstructSpecular',workgroupSize:Object.freeze([8,8,1]),
  radianceFormat:'rgba32float',repairFormat:'r32uint',
});

export function packSpecularReconstructionParams({origin=[0,0],size,nonce,
  normalCosine=.999,minimumRoughness=.03,relativeDepth=.02,absoluteDepth=.05,
  reflectivityTolerance=.01,roughnessTolerance=.01}={}) {
  const pair=(x,min)=>Array.isArray(x)&&x.length===2&&Array.from(x).every(n=>Number.isSafeInteger(n)&&n>=min&&n<=65535);
  if(!pair(origin,0)||!pair(size,1)||origin.some((n,i)=>n+size[i]>65535)
      ||!Number.isSafeInteger(nonce)||nonce<1||nonce>0xffffffff)
    throw RangeError('Bounded view rectangle and nonzero completion nonce required');
  for(const n of [normalCosine,minimumRoughness,relativeDepth,reflectivityTolerance,roughnessTolerance])
    if(!Number.isFinite(n)||n<0||n>1)throw RangeError('Finite reconstruction threshold in [0,1] required');
  if(!Number.isFinite(absoluteDepth)||absoluteDepth<0||absoluteDepth>10000)
    throw RangeError('Finite absolute depth tolerance required');
  const bytes=new Uint8Array(64),view=new DataView(bytes.buffer);
  [...origin,...size].forEach((n,i)=>view.setUint32(i*4,n,true));
  [normalCosine,minimumRoughness,relativeDepth,absoluteDepth,
    reflectivityTolerance,roughnessTolerance,0,0].forEach((n,i)=>view.setFloat32(16+i*4,n,true));
  view.setUint32(48,nonce,true);
  return bytes;
}

export function createSpecularReconstructionWGSL() {
  return `
struct SpecularReconstructionParams {
  view: vec4u,
  thresholds: vec4f,
  material: vec4f,
  epoch: vec4u,
}
@group(0) @binding(0) var<uniform> recon: SpecularReconstructionParams;
@group(0) @binding(1) var coarseRadiance: texture_2d<f32>;
@group(0) @binding(2) var primaryHit: texture_2d<f32>;
@group(0) @binding(3) var primaryColor: texture_2d<f32>;
@group(0) @binding(4) var primaryMaterial: texture_2d<f32>;
@group(0) @binding(5) var sampleCompletion: texture_2d<u32>;
@group(0) @binding(6) var cellAdmission: texture_2d<u32>;
@group(0) @binding(7) var reconstructed: texture_storage_2d<rgba32float, write>;
@group(0) @binding(8) var repairRequired: texture_storage_2d<r32uint, write>;

fn reconFinite(v: vec4f) -> bool {
  return all(abs(v) < vec4f(1e20));
}
fn reconWrite(pixel: vec2i, color: vec3f, valid: bool) {
  textureStore(reconstructed,pixel,vec4f(color,select(-1.0,1.0,valid)));
  textureStore(repairRequired,pixel,vec4u(select(1u,0u,valid),0u,0u,0u));
}
fn reconParamsValid() -> bool {
  return recon.epoch.x != 0u && all(recon.epoch.yzw == vec3u(0u))
    && all(recon.thresholds.xyz >= vec3f(0.0)) && all(recon.thresholds.xyz <= vec3f(1.0))
    && recon.thresholds.w >= 0.0 && recon.thresholds.w <= 10000.0
    && all(recon.material.xy >= vec2f(0.0)) && all(recon.material.xy <= vec2f(1.0));
}
fn reconSignalValid(coarse: vec2u) -> bool {
  return all(coarse < textureDimensions(coarseRadiance))
    && all(coarse < textureDimensions(sampleCompletion))
    && textureLoad(sampleCompletion,vec2i(coarse),0).x == recon.epoch.x;
}
fn reconGuideValid(hit: vec4f, material: vec4f, color: vec4f) -> bool {
  let n2=dot(hit.xyz,hit.xyz);
  return reconFinite(hit) && hit.w > 0.0 && n2 > 0.25 && n2 < 4.0
    && reconFinite(material) && reconFinite(color);
}
fn reconCompatible(hit: vec4f, mat: vec4f, color: vec4f,
    otherHit: vec4f, otherMat: vec4f, otherColor: vec4f) -> bool {
  if(!reconGuideValid(otherHit,otherMat,otherColor)) { return false; }
  if(otherMat.w != mat.w || otherMat.z != mat.z) { return false; }
  if(abs(otherMat.x-mat.x) > recon.material.y || abs(otherColor.w-color.w) > recon.material.x) { return false; }
  if(abs(otherHit.w-hit.w) > max(recon.thresholds.w,recon.thresholds.z*abs(hit.w))) { return false; }
  return dot(normalize(hit.xyz),normalize(otherHit.xyz)) >= recon.thresholds.x;
}
@compute @workgroup_size(8,8)
fn reconstructSpecular(@builtin(global_invocation_id) gid: vec3u) {
  if(any(recon.view.zw == vec2u(0u)) || any(recon.view > vec4u(65535u))
      || any(recon.view.xy+recon.view.zw > vec2u(65535u))) { return; }
  let local=gid.xy;
  if(any(local >= recon.view.zw)) { return; }
  let coordinate=local+recon.view.xy;
  if(any(coordinate >= textureDimensions(reconstructed))
      || any(coordinate >= textureDimensions(repairRequired))) { return; }
  let pixel=vec2i(coordinate);
  reconWrite(pixel,vec3f(0.0),false);
  if(!reconParamsValid() || any(coordinate >= textureDimensions(primaryHit))
      || any(coordinate >= textureDimensions(primaryColor))
      || any(coordinate >= textureDimensions(primaryMaterial))) { return; }
  let hit=textureLoad(primaryHit,pixel,0);
  let mat=textureLoad(primaryMaterial,pixel,0);
  let color=textureLoad(primaryColor,pixel,0);
  if(!reconFinite(hit) || !reconFinite(mat) || !reconFinite(color)) { return; }
  // No reflected contribution on a primary miss or below canonical reflectivity.
  if(hit.w < 0.0 || color.w < 0.01) { reconWrite(pixel,vec3f(0.0),true); return; }
  if(!reconGuideValid(hit,mat,color)) { return; }
  let coarse=local/2u;
  let phase=local%2u;
  if(all(phase == vec2u(0u))) {
    // An anchor already contains its OWN native-rate ray, including sharp/actor
    // pixels. Never interpolate those classes between anchors.
    if(!reconSignalValid(coarse)) { return; }
    let radiance=textureLoad(coarseRadiance,vec2i(coarse),0);
    if(!reconFinite(radiance) || radiance.a != 1.0) { return; }
    reconWrite(pixel,radiance.rgb,true);
    return;
  }
  // Only admitted opaque spheres may share. Unknown identities, characters,
  // rigid meshes, glass/water/rings and sharp materials keep native-rate repair.
  if(mat.z != 0.0 || mat.w < 0.0 || mat.w != floor(mat.w)
      || mat.x < recon.thresholds.y || mat.y > 0.001) { return; }
  if(any(coarse >= textureDimensions(cellAdmission))
      || textureLoad(cellAdmission,vec2i(coarse),0).x != recon.epoch.x) { return; }
  let fraction=vec2f(phase)*0.5;
  var sum=vec3f(0.0);
  for(var y=0u;y<2u;y++) {
    for(var x=0u;x<2u;x++) {
      let weight=select(1.0-fraction.x,fraction.x,x==1u)
        * select(1.0-fraction.y,fraction.y,y==1u);
      if(weight == 0.0) { continue; }
      let sample=coarse+vec2u(x,y);
      let sampleLocal=sample*2u;
      if(any(sampleLocal >= recon.view.zw) || !reconSignalValid(sample)) { return; }
      let samplePixel=vec2i(sampleLocal+recon.view.xy);
      if(any(vec2u(samplePixel) >= textureDimensions(primaryHit))
          || any(vec2u(samplePixel) >= textureDimensions(primaryColor))
          || any(vec2u(samplePixel) >= textureDimensions(primaryMaterial))) { return; }
      let otherHit=textureLoad(primaryHit,samplePixel,0);
      let otherMat=textureLoad(primaryMaterial,samplePixel,0);
      let otherColor=textureLoad(primaryColor,samplePixel,0);
      if(!reconCompatible(hit,mat,color,otherHit,otherMat,otherColor)) { return; }
      let radiance=textureLoad(coarseRadiance,vec2i(sample),0);
      if(!reconFinite(radiance) || radiance.a != 1.0) { return; }
      sum+=radiance.rgb*weight;
    }
  }
  reconWrite(pixel,sum,true);
}
`;
}
