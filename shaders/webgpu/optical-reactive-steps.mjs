import { createOpticalReactiveSupport } from './optical-reactive-support.mjs';

/** Exact binary max dilation in logarithmic three-tap steps. The seed and
 * transport-tile semantics stay shared with the existing optical support. */
export function createOpticalReactiveStepSupport({ h } = {}) {
  const seed = createOpticalReactiveSupport({ h }).seed;
  const header = `struct Frame { inputRect:vec4u, params:vec4u, }
@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(1) var maskIn:texture_2d<f32>;
@group(0) @binding(2) var maskOut:texture_storage_2d<rgba8unorm,write>;
`;
  const step = header + `
@compute @workgroup_size(8,8)
fn opticalReactiveStepMain(@builtin(global_invocation_id) id:vec3u) {
  let size=textureDimensions(maskOut);
  if(id.z!=0u||any(id.xy>=size)){return;}
  let p=vec2i(id.xy); let delta=frame.params.xy;
  var value=1.0;
  if(all(frame.inputRect.xy==vec2u(0u))&&all(frame.inputRect.zw==size)&&all(textureDimensions(maskIn)==size)&&
    all(delta<vec2u(16384u))&&((delta.x==0u)!=(delta.y==0u))) {
    let offset=vec2i(delta); let hi=vec2i(size)-vec2i(1);
    value=max(textureLoad(maskIn,clamp(p-offset,vec2i(0),hi),0).r,
      max(textureLoad(maskIn,p,0).r,textureLoad(maskIn,clamp(p+offset,vec2i(0),hi),0).r));
  }
  textureStore(maskOut,p,vec4f(select(0.0,1.0,value>0.0),0.0,0.0,0.0));
}
`;
  const finish = header + `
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
`;
  return { seed, step, finish, entries: { seed: 'opticalReactiveSeedMain', step: 'opticalReactiveStepMain', finish: 'opticalReactiveFinishMain' } };
}
