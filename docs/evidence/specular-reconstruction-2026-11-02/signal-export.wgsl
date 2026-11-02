
struct ExportParams { tile:vec4u, view:vec4u, }
@group(0) @binding(0) var<storage,read> records:array<u32>;
@group(0) @binding(1) var<uniform> params:ExportParams;
@group(0) @binding(2) var signal:texture_storage_2d<rgba32float,write>;
@group(0) @binding(3) var completion:texture_storage_2d<r32uint,write>;
@group(0) @binding(4) var guide:texture_storage_2d<rgba32float,write>;
@compute @workgroup_size(8,8)
fn exportSpecularSignal(@builtin(global_invocation_id) gid:vec3u) {
  if(params.view.z == 0u || params.view.w != 0u || any(params.view.xy == vec2u(0u))
    || any(params.view.xy > vec2u(65535u)) || any(params.tile > vec4u(65535u))
    || any(params.tile.zw == vec2u(0u)) || any(params.tile.xy+params.tile.zw > params.view.xy)) { return; }
  if(any(gid.xy >= params.tile.zw)) { return; }
  let local=params.tile.xy+gid.xy;
  if(any(local%2u != vec2u(0u))) { return; }
  let output=local/2u;
  if(any(output >= textureDimensions(signal)) || any(output >= textureDimensions(completion))
    || any(output >= textureDimensions(guide))) { return; }
  let pixel=vec2i(output);
  textureStore(signal,pixel,vec4f(0,0,0,-1));
  textureStore(completion,pixel,vec4u(0));
  textureStore(guide,pixel,vec4f(-1));
  let record=gid.y*params.tile.z+gid.x;
  // Divide before multiplication, so malformed large tiles cannot wrap the index.
  if(record >= arrayLength(&records)/96u) { return; }
  let offset=record*96u;
  let isSpecular=bitcast<f32>(records[offset+0u]);
  let apply=bitcast<f32>(records[offset+4u]);
  if(!(abs(isSpecular)<1e20) || !(abs(apply)<1e20)) { return; }
  var radiance=vec3f(0);
  if(isSpecular > 0.5 && apply > 0.5) {
    radiance=vec3f(bitcast<f32>(records[offset+92u]),
      bitcast<f32>(records[offset+93u]),bitcast<f32>(records[offset+94u]));
    if(!all(abs(radiance)<vec3f(1e20))) { return; }
    let classification=vec4f(bitcast<f32>(records[offset+36u]),bitcast<f32>(records[offset+44u]),bitcast<f32>(records[offset+37u]),
      1.0*bitcast<f32>(records[offset+39u])+2.0*bitcast<f32>(records[offset+38u])+4.0*bitcast<f32>(records[offset+40u])+8.0*bitcast<f32>(records[offset+41u]));
    if(!all(abs(classification)<vec4f(1e20))) { return; }
    textureStore(guide,pixel,classification);
  }
  textureStore(signal,pixel,vec4f(radiance,1));
  textureStore(completion,pixel,vec4u(params.view.z,0,0,0));
}
