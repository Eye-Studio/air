
@group(0) @binding(0) var mean:texture_2d<f32>;
@group(0) @binding(1) var sample:texture_2d<f32>;
@group(0) @binding(2) var display:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn opticalTemporalDisplayMain(@builtin(global_invocation_id) id:vec3u) {
  let dims=textureDimensions(display);
  if(id.z!=0u||any(id.xy>=dims)||any(textureDimensions(mean)!=dims)||any(textureDimensions(sample)!=dims)){return;}
  let p=vec2i(id.xy); textureStore(display,p,vec4f(textureLoad(mean,p,0).rgb,textureLoad(sample,p,0).a));
}
