@group(0) @binding(0) var image:texture_2d<f32>;
@group(0) @binding(1) var outputImage:texture_storage_2d<rgba8unorm,write>;
fn displayTransfer(color: vec3f) -> vec3f {
  var outCol = color / (color + vec3f(1.0));
  outCol = pow(max(outCol, vec3f(0.0)), vec3f(0.4545));
  if (!(outCol.x == outCol.x)) { outCol.x = 0.0; }
  if (!(outCol.y == outCol.y)) { outCol.y = 0.0; }
  if (!(outCol.z == outCol.z)) { outCol.z = 0.0; }
  return clamp(outCol, vec3f(0.0), vec3f(1.0));
}
@compute @workgroup_size(8,8) fn displayMain(@builtin(global_invocation_id) gid:vec3u){
if(any(gid.xy>=textureDimensions(outputImage))){return;}
textureStore(outputImage,vec2i(gid.xy),vec4f(displayTransfer(textureLoad(image,vec2i(gid.xy),0).rgb),1.0));}