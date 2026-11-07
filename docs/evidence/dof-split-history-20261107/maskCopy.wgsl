@group(0) @binding(0) var maskIn: texture_2d<f32>;
@group(0) @binding(1) var maskOut: texture_storage_2d<rgba8unorm, write>;
@compute @workgroup_size(8,8)
fn maskCopyMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.z!=0u || any(gid.xy>=textureDimensions(maskOut))) {return;}
  textureStore(maskOut,vec2i(gid.xy),textureLoad(maskIn,vec2i(gid.xy),0));
}