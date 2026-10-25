// Shared by standalone and ordinary Pro geometry, without material-specific masks.
export const RIGID_BRDF_WGSL = `
fn rigidSurfaceRadiance(albedo: vec3f, n: vec3f, l: vec3f, v: vec3f,
  roughness: f32, radiance: vec3f, ambient: vec3f) -> vec3f {
  let h = normalize(l + v + vec3f(1e-8));
  let nl = max(dot(n,l), 0.0);
  let nv = max(dot(n,v), 1e-4);
  let nh = max(dot(n,h), 0.0);
  let vh = max(dot(v,h), 0.0);
  let alpha2 = pow(roughness, 4.0);
  let denominator = nh * nh * (alpha2 - 1.0) + 1.0;
  let distribution = alpha2 / max(3.14159265 * denominator * denominator, 1e-7);
  let visibility = 0.5 / max(nl * sqrt(nv*nv*(1.0-alpha2)+alpha2)
    + nv * sqrt(nl*nl*(1.0-alpha2)+alpha2), 1e-5);
  let fresnel = 0.04 + 0.96 * pow(1.0-vh,5.0);
  let direct = ((1.0-fresnel)*albedo/3.14159265 + vec3f(distribution*visibility*fresnel))
    * radiance * nl;
  return direct + albedo * ambient;
}
`;
// Host-independent WGSL; linear HDR output, no astronaut-specific material masks.
export const RIGID_SURFACE_WGSL = `
struct Frame {
  viewProjection: mat4x4f,
  model: mat4x4f,
  normalModel: mat4x4f,
  camera: vec4f,
  lightDirection: vec4f,
  lightRadiance: vec4f,
  ambient: vec4f,
};
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var colorSampler: sampler;
@group(0) @binding(2) var colorMap: texture_2d<f32>;
struct Vertex {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
};
struct Surface {
  @builtin(position) clip: vec4f,
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
};
@vertex fn vsMain(input: Vertex) -> Surface {
  let p = frame.model * vec4f(input.position, 1.0);
  var output: Surface;
  output.clip = frame.viewProjection * p;
  output.position = p.xyz;
  output.normal = (frame.normalModel * vec4f(input.normal, 0.0)).xyz;
  output.uv = input.uv;
  return output;
}
${RIGID_BRDF_WGSL}
@fragment fn fsMain(input: Surface) -> @location(0) vec4f {
  let albedo = textureSample(colorMap, colorSampler, input.uv).rgb;
  let n = normalize(input.normal);
  let l = normalize(frame.lightDirection.xyz);
  let v = normalize(frame.camera.xyz - input.position);
  let roughness = clamp(frame.lightDirection.w, 0.04, 1.0);
  return vec4f(rigidSurfaceRadiance(albedo,n,l,v,roughness,frame.lightRadiance.rgb,frame.ambient.rgb),1.0);
}
`;
