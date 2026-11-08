/** Hit0.w is a full-range ray distance, NOT a normal lane. Never let it overflow
 * a F16 normal-history alpha and poison correspondence on planetary scenes. */
export function createOpticalGuideNormalWGSL() {
  return `
@group(0) @binding(0) var hit:texture_2d<f32>;
@group(0) @binding(1) var normal:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn opticalGuideNormalMain(@builtin(global_invocation_id) id:vec3u) {
  let dims=textureDimensions(normal);
  if(id.z!=0u||any(id.xy>=dims)||any(textureDimensions(hit)!=dims)){return;}
  let p=vec2i(id.xy); textureStore(normal,p,vec4f(textureLoad(hit,p,0).xyz,0.0));
}
`;
}
