
@group(0) @binding(0) var mean:texture_2d<f32>;
@group(0) @binding(1) var sample:texture_2d<f32>;
@group(0) @binding(2) var display:texture_storage_2d<rgba16float,write>;
@group(0) @binding(3) var fallback:texture_2d<f32>;
@group(0) @binding(4) var physicalDemand:texture_2d<u32>;
@compute @workgroup_size(8,8)
fn opticalTemporalDisplayMain(@builtin(global_invocation_id) id:vec3u) {
  let dims=textureDimensions(display);
  if(id.z!=0u||any(id.xy>=dims)||any(textureDimensions(mean)!=dims)||any(textureDimensions(sample)!=dims)||any(textureDimensions(fallback)!=dims)||any(textureDimensions(physicalDemand)!=(dims+7u)/8u)){return;}
  let p=vec2i(id.xy);
  let estimate=textureLoad(mean,p,0); let base=textureLoad(fallback,p,0);
  var color=vec3f(0.0); var alpha=0.0;
  if(all(abs(base)<=vec4f(65504.0))){color=base.rgb;alpha=base.a;}
  if(all(abs(estimate.rgb)<=vec3f(65504.0))&&estimate.w>=1.0&&estimate.w<=64.0){color=estimate.rgb;}
  let present=(textureLoad(physicalDemand,vec2i(id.xy/8u),0).r&1u)!=0u;
  if(present) {
    let current=textureLoad(sample,p,0);
    if(all(abs(current)<=vec4f(65504.0))){alpha=current.a;}
  }
  textureStore(display,p,vec4f(color,alpha));
}
