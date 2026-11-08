

// Relative engine radiometry: retain the existing unit-albedo Lambertian
// reference. Irradiance E = pi * L at normal incidence; phases use E, not L.
const SOLAR_DIFFUSE_PER_UNIT: f32 = 0.06;
const SOLAR_IRRADIANCE_PER_UNIT: f32 = SOLAR_DIFFUSE_PER_UNIT * 3.141592653589793;



const BODY_ATMOSPHERE_THICKNESS = 100000.0;
const BODY_ATMOSPHERE_SCALE_HEIGHT = 8500.0;
const CLOUD_LAYER_BOTTOM = 1800.0;
const CLOUD_LAYER_TOP = 12000.0;
const SURFACE_RAY_BIAS = 2.0;

struct FrameUniforms {
  resolutionEyeTime: vec4f,
  camPosFov: vec4f,
  camAnglesApertureFocus: vec4f,
  flags0: vec4f,
  flags1: vec4f,
  flags2: vec4f,
  params0: vec4f,
  lightColor: vec4f,
  playerLightPosIntensity: vec4f,
  playerLightColor: vec4f,
  sunDirIntensity: vec4f,
  atmosphereParams: vec4f,
  atmosphereColor: vec4f,
  renderParams: vec4f,
  bodyCenterRadius: vec4f,
  renderOriginPad: vec4f,
  cloudLayer: vec4f,
  terrainTile: vec4f,
  cameraForward: vec4f,
  cameraRight: vec4f,
  cameraUp: vec4f,
  characterShadow: vec4f,
  characterParams: vec4f,
  playerLightBeam: vec4f,
  labMaterialParams: vec4f,
  orbitalFrame: vec4f, // radial X/Z, camera distance from centerline, camera body Y
  orbitalDetail: vec4f, // xyz = arc/iterations/ribs; w = integer coverageSampleIndex 0..4
  // Previous presented camera relative to CURRENT render origin (see docs/motion-vector-contract.md).
  prevCamPosFov: vec4f,
  prevCamForward: vec4f, // xyz basis, w = correspondence valid
  prevCamRight: vec4f,   // xyz basis, w = rayYSign for motion UV (-1 browser, +1 native)
  prevCamUp: vec4f,
};

struct LineLightPrim {
  p0Radius: vec4f,
  p1Emission: vec4f,
  colorPad: vec4f,
};

struct Sphere {
  centerRadius: vec4f,
  colorReflectivity: vec4f,
  roughnessEmission: vec4f,
  // Previous PRESENTED center relative to the CURRENT render origin.
  prevCenterPad: vec4f,
};

struct BoxPrim {
  centerHalfX: vec4f,
  axisXHalfY: vec4f,
  axisYHalfZ: vec4f,
  axisZReflectivity: vec4f,
  colorRoughness: vec4f,
  matTypePad: vec4f,
};

struct Hit {
  t: f32,
  normal: vec3f,
  color: vec3f,
  reflectivity: f32,
  roughness: f32,
  emission: f32,
  isGravityBody: f32,
  isCharacter: f32,
  isRing: f32,
  isWater: f32,
  uv: vec2f,
  // Authoritative sphere slot; -1 = non-sphere (never approximate by surface distance).
  sphereId: f32,
};

struct FragmentOutput {
  @location(0) color: vec4f,
  @location(1) focus: vec4f,
};

@group(0) @binding(0) var<uniform> u: FrameUniforms;















// Terrain heightfield packet (EngineTerrainGpuPacket): header + Y grid. Disabled header => no behavior change.

// Water-surface packet (EngineWaterGpuPacket): fixed 32-float header. Disabled => no water behavior.


// Stable ABI slots — keep in sync with engine/terrain/gpu-packet.js / docs/terrain-gpu-contract.md
const TERRAIN_GPU_VERSION: f32 = 1.0;
const TERRAIN_HDR_VERSION: i32 = 0;
const TERRAIN_HDR_ENABLED: i32 = 1;
const TERRAIN_HDR_CELLS: i32 = 2;
const TERRAIN_HDR_SPACING: i32 = 3;
const TERRAIN_HDR_MIN_X: i32 = 4;
const TERRAIN_HDR_MAX_X: i32 = 5;
const TERRAIN_HDR_MIN_Z: i32 = 6;
const TERRAIN_HDR_MAX_Z: i32 = 7;
const TERRAIN_HDR_MIN_Y: i32 = 8;
const TERRAIN_HDR_MAX_Y: i32 = 9;
const TERRAIN_HDR_ORIGIN_X: i32 = 10;
const TERRAIN_HDR_ORIGIN_Y: i32 = 11;
const TERRAIN_HDR_ORIGIN_Z: i32 = 12;
const TERRAIN_HDR_EAST_X: i32 = 13;
const TERRAIN_HDR_EAST_Y: i32 = 14;
const TERRAIN_HDR_EAST_Z: i32 = 15;
const TERRAIN_HDR_UP_X: i32 = 16;
const TERRAIN_HDR_UP_Y: i32 = 17;
const TERRAIN_HDR_UP_Z: i32 = 18;
const TERRAIN_HDR_SOUTH_X: i32 = 19;
const TERRAIN_HDR_SOUTH_Y: i32 = 20;
const TERRAIN_HDR_SOUTH_Z: i32 = 21;
const TERRAIN_HEADER_FLOATS: i32 = 32;
const TERRAIN_MAX_CELLS: i32 = 512;


fn coverageSampleFramebufferOffset(encodedIndex: f32) -> vec2f {
  // Integer index, not a packed vec2: 0 = center, 1..4 = symmetric framebuffer offsets.
  // Invalid encodings stay at the pixel center and never index the table out of range.
  let index = i32(round(encodedIndex));
  if (abs(encodedIndex - f32(index)) > 1.0e-4 || index <= 0 || index > 4) {
    return vec2f(0.0);
  }
  let offsets = array<vec2f, 4>(
    vec2f(-0.25, -0.25),
    vec2f(0.25, -0.25),
    vec2f(-0.25, 0.25),
    vec2f(0.25, 0.25)
  );
  return offsets[index - 1];
}













fn uResolution() -> vec2f { return u.resolutionEyeTime.xy; }
fn uEyeOffsetX() -> f32 { return u.resolutionEyeTime.z; }

fn uCamPos() -> vec3f { return u.camPosFov.xyz; }









fn uFov() -> f32 { return u.camPosFov.w; }


fn uAperture() -> f32 { return u.camAnglesApertureFocus.z; }
fn uFocusDist() -> f32 { return u.camAnglesApertureFocus.w; }





fn uCamForward() -> vec3f { return normalize(u.cameraForward.xyz); }
fn uCamRight() -> vec3f { return normalize(u.cameraRight.xyz); }
fn uCamUp() -> vec3f { return normalize(u.cameraUp.xyz); }







// Shared by active Standard and Pro. Packed character weight is quantized in Pro.



fn proScreenUv(pixel: vec2i, dims: vec2u) -> vec2f {
  var frag = vec2f(f32(pixel.x) + 0.5, f32(pixel.y) + 0.5);
  frag.x = frag.x - uEyeOffsetX();
  var baseUv = (frag - 0.5 * uResolution()) / uResolution().y;
  baseUv.y = -baseUv.y;
  let coverage = coverageSampleFramebufferOffset(u.orbitalDetail.w);
  if (u.orbitalDetail.w != 0.0) {
    let resY = uResolution().y;
    baseUv.x = baseUv.x + coverage.x / resY;
    // Native strips the canvas Y flip above; this is framebuffer sample dy.
    baseUv.y = baseUv.y + coverage.y * u.prevCamRight.w / resY;
  }
  return baseUv;
}
fn proCameraRay(baseUv: vec2f, lensDisk: vec2f, dofOn: f32) -> vec3f {
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let fovScale = tan(radians(uFov()) * 0.5);
  let rdIdeal = normalize(forward + baseUv.x * fovScale * right + baseUv.y * fovScale * up);
  var camPos = uCamPos();
  var rd = rdIdeal;
  if (dofOn > 0.5 && uAperture() > 0.0001) {
    let lensRadius = uAperture() * 0.5;
    let lensOffset = (right * lensDisk.x + up * lensDisk.y) * lensRadius;
    camPos = uCamPos() + lensOffset;
    let focusPoint = uCamPos() + rdIdeal * uFocusDist();
    rd = normalize(focusPoint - camPos);
  }
  return rd;
}
fn proCameraPos(baseUv: vec2f, lensDisk: vec2f, dofOn: f32) -> vec3f {
  let right = uCamRight();
  let up = uCamUp();
  var camPos = uCamPos();
  if (dofOn > 0.5 && uAperture() > 0.0001) {
    let lensRadius = uAperture() * 0.5;
    let lensOffset = (right * lensDisk.x + up * lensDisk.y) * lensRadius;
    camPos = uCamPos() + lensOffset;
  }
  return camPos;
}
fn packAtmosphereDistance(distance: f32) -> f32 {
  return select(log2(1.0 + max(distance, 0.0)), -1.0, distance < 0.0);
}
@group(1) @binding(0) var reuseHit0:texture_2d<f32>;
@group(1) @binding(1) var reuseHit1:texture_2d<f32>;
@group(1) @binding(2) var reuseHit2:texture_2d<f32>;
@group(1) @binding(3) var reuseHit3:texture_2d<f32>;
@group(1) @binding(4) var reuseMain0:texture_2d<f32>;
@group(1) @binding(5) var reuseMain1:texture_2d<f32>;
@group(1) @binding(6) var reuseMain2:texture_2d<f32>;
@group(1) @binding(7) var reuseMainHdr:texture_2d<f32>;
@group(1) @binding(8) var reuseBg0:texture_2d<f32>;
@group(1) @binding(9) var reuseBg1:texture_2d<f32>;
@group(1) @binding(10) var reuseBg2:texture_2d<f32>;
@group(1) @binding(11) var reuseBgHdr:texture_2d<f32>;
@group(1) @binding(12) var reuseCachedHdr:texture_storage_2d<rgba16float,write>;
@group(1) @binding(13) var reuseMissMask:texture_storage_2d<r32uint,write>;
var<workgroup> reuseRejected:atomic<u32>;
struct ReuseResult { rgb:vec3f, valid:bool, }
fn reuseFinite(v:f32)->bool{return (bitcast<u32>(v)&0x7f800000u)!=0x7f800000u;}
fn reuseFinite3(v:vec3f)->bool{return all((bitcast<vec3u>(v)&vec3u(0x7f800000u))!=vec3u(0x7f800000u));}
fn reuseFinite4(v:vec4f)->bool{return all((bitcast<vec4u>(v)&vec4u(0x7f800000u))!=vec4u(0x7f800000u));}
fn reuseIdentity(v:vec4f)->bool {
  return reuseFinite4(v)&&v.z>=0.0&&v.z<=65504.0&&floor(v.z)==v.z&&
    v.w>=-1.0&&v.w<=65504.0&&floor(v.w)==v.w&&v.x>=0.65&&v.x<=1.0;
}
fn reuseCenterIdentity(v:vec4f)->bool {
  return reuseFinite4(v)&&v.z>=0.0&&v.z<=65504.0&&floor(v.z)==v.z&&
    v.w>=-1.0&&v.w<=65504.0&&floor(v.w)==v.w&&v.x>=0.0&&v.x<=1.0;
}
fn reuseTryCache(c0:texture_2d<f32>,c1:texture_2d<f32>,c2:texture_2d<f32>,hdr:texture_2d<f32>,
  q:vec2f,world:vec3f,normal:vec3f,material:vec4f,identity:vec4f,tolerance:f32,size:vec2u)->ReuseResult {
  if(any(q<vec2f(0.0))||any(q>=vec2f(size)-vec2f(1.0))){return ReuseResult(vec3f(0.0),false);}
  let base=vec2i(floor(q));
  if(any(base<vec2i(0))||any(base+vec2i(1)>=vec2i(size))){return ReuseResult(vec3f(0.0),false);}
  let fraction=fract(q); var rgb=vec3f(0.0);
  for(var i=0u;i<4u;i++){
    let offset=vec2i(i32(i&1u),i32(i>>1u)); let pixel=base+offset;
    let hit=textureLoad(c0,pixel,0); let surface=textureLoad(c1,pixel,0);
    let tag=textureLoad(c2,pixel,0); let color=textureLoad(hdr,pixel,0).rgb;
    if(!reuseFinite4(hit)||!(hit.w>0.0)||!reuseFinite4(surface)||!reuseIdentity(tag)||!reuseFinite3(color)||
      tag.z!=identity.z||tag.w!=identity.w||surface.w>0.8||
      any(abs(surface-material)>vec4f(0.08))||abs(tag.x-identity.x)>0.08||!(dot(hit.xyz,hit.xyz)>0.0)){
      return ReuseResult(vec3f(0.0),false);
    }
    let cachedPoint=uCamPos()+proCameraRay(proScreenUv(pixel,size),vec2f(0.0),0.0)*hit.w;
    let cachedNormal=normalize(hit.xyz); let nominalRay=normalize(world-uCamPos());
    if(!reuseFinite3(cachedPoint)||!reusePlaneCompatible(cachedPoint,world,uCamPos(),cachedNormal,normal,nominalRay,tolerance)){
      return ReuseResult(vec3f(0.0),false);
    }
    let weight=select(1.0-fraction.x,fraction.x,offset.x==1)*select(1.0-fraction.y,fraction.y,offset.y==1);
    rgb+=color*weight;
  }
  return ReuseResult(rgb,reuseFinite3(rgb));
}
fn reusePlaneCompatible(cachedPoint:vec3f,world:vec3f,camera:vec3f,cachedNormal:vec3f,
  actualNormal:vec3f,nominalRay:vec3f,tolerance:f32)->bool {
  let denominator=dot(nominalRay,cachedNormal);
  let residual=dot(cachedPoint-world,cachedNormal);
  let intersection=dot(cachedPoint-camera,cachedNormal)/denominator;
  return reuseFinite(denominator)&&abs(denominator)>=0.001&&reuseFinite(residual)&&
    abs(residual)<=tolerance&&reuseFinite(intersection)&&intersection>0.0&&
    dot(cachedNormal,actualNormal)>=0.98;
}
@compute @workgroup_size(8,8)
fn apertureRadianceReuseMain(@builtin(global_invocation_id) gid:vec3u,
  @builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) lane:u32){
  if(lane==0u){atomicStore(&reuseRejected,0u);} workgroupBarrier();
  let size=textureDimensions(reuseCachedHdr);
  let reuseActive=gid.z==0u&&all(gid.xy<size);
  if(reuseActive){
    let pixel=vec2i(gid.xy); var accepted=false; var rgb=vec3f(0.0); var depth=-1.0;
    let dimensionsOk=all(size>vec2u(0u))&&all(vec2f(size)==uResolution())&&
      all(textureDimensions(reuseMissMask)==(size+7u)/8u)&&
      all(textureDimensions(reuseHit0)==size)&&all(textureDimensions(reuseHit1)==size)&&
      all(textureDimensions(reuseHit2)==size)&&all(textureDimensions(reuseHit3)==size)&&
      all(textureDimensions(reuseMain0)==size)&&all(textureDimensions(reuseMain1)==size)&&
      all(textureDimensions(reuseMain2)==size)&&all(textureDimensions(reuseMainHdr)==size)&&
      all(textureDimensions(reuseBg0)==size)&&all(textureDimensions(reuseBg1)==size)&&
      all(textureDimensions(reuseBg2)==size)&&all(textureDimensions(reuseBgHdr)==size);
    let cameraOk=reuseFinite3(uCamPos())&&reuseFinite3(u.cameraForward.xyz)&&reuseFinite3(u.cameraRight.xyz)&&
      reuseFinite3(u.cameraUp.xyz)&&dot(u.cameraForward.xyz,u.cameraForward.xyz)>1e-20&&
      dot(u.cameraRight.xyz,u.cameraRight.xyz)>1e-20&&dot(u.cameraUp.xyz,u.cameraUp.xyz)>1e-20&&
      reuseFinite(uFov())&&uFov()>0.0&&uFov()<179.0&&reuseFinite(uAperture())&&uAperture()>=0.0&&
      reuseFinite(uFocusDist())&&uFocusDist()>0.0&&u.orbitalDetail.w==0.0&&uEyeOffsetX()==0.0;
    if(dimensionsOk&&cameraOk){
      let hit=textureLoad(reuseHit0,pixel,0); let material=textureLoad(reuseHit1,pixel,0);
      let identity=textureLoad(reuseHit2,pixel,0); let lens=textureLoad(reuseHit3,pixel,0).zw;
      depth=hit.w;
      if(reuseFinite4(hit)&&depth>0.0&&reuseFinite4(material)&&reuseCenterIdentity(identity)&&
        all(abs(lens)<=vec2f(1.0))&&dot(lens,lens)<=1.000001&&dot(hit.xyz,hit.xyz)>0.0){
        if(all(lens==vec2f(0.0))){
          let center0=textureLoad(reuseMain0,pixel,0); let center1=textureLoad(reuseMain1,pixel,0);
          let center2=textureLoad(reuseMain2,pixel,0); let centerRgb=textureLoad(reuseMainHdr,pixel,0).rgb;
          if(all(bitcast<vec4u>(center0)==bitcast<vec4u>(hit))&&
            all(bitcast<vec4u>(center1)==bitcast<vec4u>(material))&&
            all(bitcast<vec4u>(center2)==bitcast<vec4u>(identity))&&reuseFinite3(centerRgb)){
            accepted=true;rgb=centerRgb;
          }
        }
        if(!accepted&&reuseIdentity(identity)&&material.w<=0.8){
        let on=select(0.0,1.0,any(lens!=vec2f(0.0))); let uv=proScreenUv(pixel,size);
        let world=proCameraPos(uv,lens,on)+proCameraRay(uv,lens,on)*depth;
        let r=uCamRight(); let up=uCamUp(); let f=uCamForward(); let determinant=dot(r,cross(up,f));
        if(reuseFinite3(world)&&reuseFinite(determinant)&&abs(determinant)>1e-6){
          let delta=world-uCamPos();
          let coordinates=vec3f(dot(delta,cross(up,f)),dot(delta,cross(f,r)),dot(delta,cross(r,up)))/determinant;
          let scale=tan(radians(uFov())*0.5); let nominalDistance=length(delta);
          let q=vec2f(coordinates.x,-coordinates.y)/(coordinates.z*scale)*uResolution().y+uResolution()*0.5-vec2f(0.5);
          let tolerance=max(0.01,nominalDistance*scale/uResolution().y*1.5);
          if(coordinates.z>0.01&&all(abs(q)<=vec2f(1e20))&&reuseFinite(tolerance)){
            var result=reuseTryCache(reuseMain0,reuseMain1,reuseMain2,reuseMainHdr,q,world,normalize(hit.xyz),material,identity,tolerance,size);
            if(!result.valid){result=reuseTryCache(reuseBg0,reuseBg1,reuseBg2,reuseBgHdr,q,world,normalize(hit.xyz),material,identity,tolerance,size);}
            accepted=result.valid; rgb=result.rgb;
          }
        }
        }
      }
    }
    if(!accepted){atomicOr(&reuseRejected,1u);rgb=vec3f(0.0);}
    if(!reuseFinite(depth)){depth=-1.0;}
    textureStore(reuseCachedHdr,pixel,vec4f(rgb,packAtmosphereDistance(depth)));
  }
  workgroupBarrier();
  if(lane==0u&&group.z==0u&&all(group.xy<textureDimensions(reuseMissMask))){
    textureStore(reuseMissMask,vec2i(group.xy),vec4u(atomicLoad(&reuseRejected),0u,0u,0u));
  }
}
