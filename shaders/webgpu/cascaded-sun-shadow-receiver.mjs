import { createCascadedSunShadowLookupWGSL } from './cascaded-sun-shadow.mjs';

export function cascadedSunShadowReceiverEntries(visibility) {
  if(![2,4,6].includes(visibility))throw RangeError('Shadow receiver visibility');
  return [{binding:0,visibility,buffer:{type:'uniform',minBindingSize:224}},
    {binding:1,visibility,texture:{sampleType:'depth',viewDimension:'2d',multisampled:false}},
    {binding:2,visibility,texture:{sampleType:'depth',viewDimension:'2d',multisampled:false}}];
}

/** Explicit optional layout. Preserves default consumer identifiers/entrypoint,
 * NOT the default binding ABI. Host must opt into 224B + two valid depth views.
 * All positions share the fixed caster mesh's local metre frame. Multiply the
 * resulting visibility into direct Sun only. No shader factory is rewired. */
export function createCascadedSunShadowReceiverWGSL(group=1) {
  if(!Number.isInteger(group)||group<0||group>3)throw RangeError('Shadow receiver bind group');
  return createCascadedSunShadowLookupWGSL()+`
struct CascadedSunShadowReceiver {
 localToShadow:mat4x4f, inputToLocal:mat4x4f, params:vec4f,
 nearMatrix:mat4x4f, nearParams:vec4f,
}
@group(${group}) @binding(0) var<uniform> staticSunReceiver:CascadedSunShadowReceiver;
@group(${group}) @binding(1) var staticSunMap:texture_depth_2d;
@group(${group}) @binding(2) var staticSunNearMap:texture_depth_2d;
fn staticSunVisibility(inputPosition:vec3f)->f32{
 if(staticSunReceiver.params.x<0.5){return 1.0;}
 let local=staticSunReceiver.inputToLocal*vec4f(inputPosition,1.0);
 return cascadedSunShadowVisibility(staticSunMap,staticSunNearMap,
  staticSunReceiver.localToShadow,staticSunReceiver.nearMatrix,local.xyz,
  vec2f(staticSunReceiver.params.y,staticSunReceiver.nearParams.y),
  staticSunReceiver.params.x>=0.5,staticSunReceiver.nearParams.x>=0.5,
  staticSunReceiver.nearParams.z,staticSunReceiver.nearParams.w);
}
`;
}
