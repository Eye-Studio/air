
@group(1) @binding(0) var baseHit: texture_storage_2d<rgba32float,read>;
@group(1) @binding(4) var baseLit: texture_storage_2d<rgba16float,read>;
@group(1) @binding(8) var baseHdr: texture_storage_2d<rgba16float,write>;
@group(2) @binding(0) var<uniform> baseTile:vec4u;
@group(3) @binding(1) var baseDemand:texture_2d<u32>;
fn packAtmosphereDistance(distance: f32) -> f32 {
  return select(log2(1.0 + max(distance, 0.0)), -1.0, distance < 0.0);
}
@compute @workgroup_size(8,8)
fn apertureBaseHdrMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.z!=0u||any(gid.xy>=baseTile.zw)){return;}
  let dims=textureDimensions(baseHit);
  if(any(baseTile.xy>dims)||any(baseTile.zw>dims-baseTile.xy)){return;}
  if(any(textureDimensions(baseDemand)!=(dims+7u)/8u)){return;}
  let pixel=vec2i(baseTile.xy+gid.xy);
  if((textureLoad(baseDemand,pixel/8,0).r&1u)==0u){return;}
  textureStore(baseHdr,pixel,vec4f(textureLoad(baseLit,pixel).rgb,packAtmosphereDistance(textureLoad(baseHit,pixel).w)));
}