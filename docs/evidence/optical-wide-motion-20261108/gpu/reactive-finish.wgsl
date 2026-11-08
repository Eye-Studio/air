struct Frame { inputRect:vec4u, params:vec4u, }
@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(1) var maskIn:texture_2d<f32>;
@group(0) @binding(2) var maskOut:texture_storage_2d<rgba8unorm,write>;

@group(0) @binding(3) var<storage,read> opticalTransportTiles:array<u32>;
@compute @workgroup_size(8,8)
fn opticalReactiveFinishMain(@builtin(global_invocation_id) id:vec3u) {
  let size=textureDimensions(maskOut);
  if(id.z!=0u||any(id.xy>=size)){return;}
  let tileSize=(size+7u)/8u; let words=tileSize.x*tileSize.y;
  var value=true;
  if(all(frame.inputRect.xy==vec2u(0u))&&all(frame.inputRect.zw==size)&&all(textureDimensions(maskIn)==size)&&
    frame.params.w==words&&arrayLength(&opticalTransportTiles)>=words) {
    // These rectangles already include aperture support. OR only once, after
    // both axes, so they are never expanded for a second time.
    value=textureLoad(maskIn,vec2i(id.xy),0).r>0.0||opticalTransportTiles[(id.y/8u)*tileSize.x+id.x/8u]!=0u;
  }
  textureStore(maskOut,vec2i(id.xy),vec4f(select(0.0,1.0,value),0.0,0.0,0.0));
}
