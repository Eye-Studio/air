
struct ExportParams { tile:vec4u, view:vec4u, }
@group(0) @binding(0) var<storage,read> records:array<u32>;
@group(0) @binding(1) var<uniform> params:ExportParams;
@group(0) @binding(2) var signal:texture_storage_2d<rgba32float,write>;
@group(0) @binding(3) var completion:texture_storage_2d<r32uint,write>;
@group(0) @binding(4) var guide:texture_storage_2d<rgba32float,write>;

@group(0) @binding(5) var nativeSignal:texture_storage_2d<rgba32float,write>;
@group(0) @binding(6) var ownBaseWeight:texture_storage_2d<rgba32float,write>;
@group(0) @binding(7) var primaryHit:texture_storage_2d<rgba32float,write>;
@group(0) @binding(8) var primaryColor:texture_storage_2d<rgba32float,write>;
@group(0) @binding(9) var primaryMaterial:texture_storage_2d<rgba32float,write>;
@compute @workgroup_size(8,8)
fn exportSpecularSignal(@builtin(global_invocation_id) gid:vec3u) {
  if(params.view.z == 0u || params.view.w != 0u || any(params.view.xy == vec2u(0u))
    || any(params.view.xy > vec2u(65535u)) || any(params.tile > vec4u(65535u))
    || any(params.tile.zw == vec2u(0u)) || any(params.tile.xy+params.tile.zw > params.view.xy)) { return; }
  if(any(gid.xy >= params.tile.zw)) { return; }
  let local=params.tile.xy+gid.xy;
  if(any(local >= textureDimensions(nativeSignal)) || any(local >= textureDimensions(ownBaseWeight))
    || any(local >= textureDimensions(primaryHit)) || any(local >= textureDimensions(primaryColor))
    || any(local >= textureDimensions(primaryMaterial))) { return; }
  let full=vec2i(local);
  textureStore(nativeSignal,full,vec4f(0,0,0,-1));
  // Finite out-of-range sentinel: WGSL creation-time NaN constants are invalid.
  textureStore(ownBaseWeight,full,vec4f(0,0,0,2));
  textureStore(primaryHit,full,vec4f(0,0,0,-1));
  textureStore(primaryColor,full,vec4f(0));textureStore(primaryMaterial,full,vec4f(0));
  let anchor=all(local%2u == vec2u(0u));
  let pixel=vec2i(local/2u);
  if(anchor) {
    if(any(local/2u >= textureDimensions(signal)) || any(local/2u >= textureDimensions(completion))
      || any(local/2u >= textureDimensions(guide))) { return; }
    textureStore(signal,pixel,vec4f(0,0,0,-1));textureStore(completion,pixel,vec4u(0));
    textureStore(guide,pixel,vec4f(-1));
  }
  let record=gid.y*params.tile.z+gid.x;
  if(record >= arrayLength(&records)/96u) { return; }
  let offset=record*96u;
  let isSpecular=bitcast<f32>(records[offset+0u]);let apply=bitcast<f32>(records[offset+4u]);
  if(!(abs(isSpecular)<1e20) || !(abs(apply)<1e20)) { return; }
  var radiance=vec3f(0);var baseWeight=vec4f(0,0,0,-1);var sampleGuide=vec4f(-1);
  let hitData=vec4f(vec3f(bitcast<f32>(records[offset+28u]),bitcast<f32>(records[offset+29u]),bitcast<f32>(records[offset+30u])),bitcast<f32>(records[offset+24u]));
  let colorData=vec4f(vec3f(bitcast<f32>(records[offset+32u]),bitcast<f32>(records[offset+33u]),bitcast<f32>(records[offset+34u])),bitcast<f32>(records[offset+35u]));
  let c=vec4f(bitcast<f32>(records[offset+36u]),bitcast<f32>(records[offset+44u]),bitcast<f32>(records[offset+37u]),1.0*bitcast<f32>(records[offset+39u])+2.0*bitcast<f32>(records[offset+38u])+4.0*bitcast<f32>(records[offset+40u])+8.0*bitcast<f32>(records[offset+41u]));
  let materialData=vec4f(c.x,c.z,c.w,c.y);
  if(!all(abs(hitData)<vec4f(1e20)) || !all(abs(colorData)<vec4f(1e20)) || !all(abs(materialData)<vec4f(1e20))) { return; }
  if(isSpecular > 0.5 && apply > 0.5) {
    radiance=vec3f(bitcast<f32>(records[offset+92u]),bitcast<f32>(records[offset+93u]),bitcast<f32>(records[offset+94u]));
    baseWeight=vec4f(vec3f(bitcast<f32>(records[offset+48u]),bitcast<f32>(records[offset+49u]),bitcast<f32>(records[offset+50u])),bitcast<f32>(records[offset+6u])*0.9*bitcast<f32>(records[offset+5u]));
    if(!all(abs(radiance)<vec3f(1e20)) || !all(abs(baseWeight)<vec4f(1e20))
      || baseWeight.a < 0.0 || baseWeight.a > 1.0) { return; }
    sampleGuide=c;
  }
  textureStore(nativeSignal,full,vec4f(radiance,1));textureStore(ownBaseWeight,full,baseWeight);
  textureStore(primaryHit,full,hitData);textureStore(primaryColor,full,colorData);
  textureStore(primaryMaterial,full,materialData);
  if(anchor) { textureStore(signal,pixel,vec4f(radiance,1));textureStore(guide,pixel,sampleGuide);
    textureStore(completion,pixel,vec4u(params.view.z,0,0,0)); }
}
