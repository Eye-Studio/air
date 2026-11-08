/** Transition only outside the host's guaranteed physical object support.
 * Coverage weights are not lens samples/history and must never enter means. */
export function createOpticalHybridCompositeWGSL() {
  return `
@group(0) @binding(0) var hybridPhysical:texture_2d<f32>;
@group(0) @binding(1) var hybridFallback:texture_2d<f32>;
@group(0) @binding(2) var hybridWeight:texture_2d<f32>;
@group(0) @binding(3) var hybridOutput:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn opticalHybridCompositeMain(@builtin(global_invocation_id) gid:vec3u){
  let size=textureDimensions(hybridOutput);
  if(gid.z!=0u||any(gid.xy>=size)||any(textureDimensions(hybridPhysical)!=size)||
    any(textureDimensions(hybridFallback)!=size)||any(textureDimensions(hybridWeight)!=(size+7u)/8u)){return;}
  let pixel=vec2i(gid.xy); let base=textureLoad(hybridFallback,pixel,0);
  // One coarse guard ring retains exact weight 1 throughout physical core tiles.
  let position=(vec2f(gid.xy)+0.5)/8.0-0.5;
  let first=vec2i(floor(position)); let fraction=fract(position);
  let last=vec2i(textureDimensions(hybridWeight))-1;
  var weight=0.0;
  for(var y=0;y<2;y++){for(var x=0;x<2;x++){
    let p=clamp(first+vec2i(x,y),vec2i(0),last);
    let w=select(1.0-fraction.x,fraction.x,x==1)*select(1.0-fraction.y,fraction.y,y==1);
    weight+=textureLoad(hybridWeight,p,0).r*w;
  }}
  var color=base.rgb;
  if(weight>0.0&&weight<=1.0){
    let physical=textureLoad(hybridPhysical,pixel,0).rgb;
    if(all(abs(physical)<=vec3f(65504.0))){
      // Endpoint branches preserve exact source bytes; never mix metadata alpha.
      if(weight==1.0){color=physical;}else{color=mix(base.rgb,physical,weight);}
    }
  }
  textureStore(hybridOutput,pixel,vec4f(color,base.a));
}
`;
}
