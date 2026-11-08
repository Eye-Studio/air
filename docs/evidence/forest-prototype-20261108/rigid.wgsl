
struct Frame {
  viewProjection: mat4x4f, model: mat4x4f, normalModel: mat4x4f,
  camera: vec4f, lightDirection: vec4f, lightRadiance: vec4f, ambient: vec4f,
  previousViewProjection: mat4x4f, previousModel: mat4x4f,
  motion: vec4f, viewport: vec4f,
};
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var colorSampler: sampler;
@group(0) @binding(2) var colorMap: texture_2d<f32>;
@group(0) @binding(3) var sceneHit: texture_2d<f32>;
struct Vertex { @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, };
struct Surface {
  @builtin(position) clip: vec4f, @location(0) position: vec3f,
  @location(1) normal: vec3f, @location(2) uv: vec2f,
  @location(3) currentClip: vec4f, @location(4) previousClip: vec4f,
};
@vertex fn vsMain(input: Vertex) -> Surface {
  let position=frame.model*vec4f(input.position,1.0);
  var out: Surface;
  out.clip=frame.viewProjection*position;out.currentClip=out.clip;
  out.previousClip=frame.previousViewProjection*frame.previousModel*vec4f(input.position,1.0);
  out.position=position.xyz;out.normal=(frame.normalModel*vec4f(input.normal,0.0)).xyz;
  out.uv=input.uv;return out;
}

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

struct ProOutput { @location(0) radiance:vec4f, @location(1) hit:vec4f, @location(2) material:vec4f, };
fn framebufferUv(clip:vec4f)->vec2f{return vec2f(clip.x,-clip.y)/clip.w*.5+.5;}
@fragment fn fsMain(input:Surface)->ProOutput {
  let distance=length(input.position-frame.camera.xyz);
  let previousDepth=textureLoad(sceneHit,vec2i(input.clip.xy),0).w;
  if(previousDepth>0.0 && distance>previousDepth+0.003){discard;}
  let normal=normalize(input.normal);
  let view=normalize(frame.camera.xyz-input.position);
  let albedo=textureSample(colorMap,colorSampler,input.uv).rgb;
  let color=rigidSurfaceRadiance(albedo,normal,normalize(frame.lightDirection.xyz),view,
    clamp(frame.lightDirection.w,.04,1.0),frame.lightRadiance.rgb,frame.ambient.rgb);
  var motion=vec2f(0.0);
  if(frame.motion.z>0.5 && input.currentClip.w>1e-4 && input.previousClip.w>1e-4){
    motion=(framebufferUv(input.currentClip)-framebufferUv(input.previousClip))*frame.motion.xy;
  }
  var out:ProOutput;
  out.radiance=vec4f(color,log2(1.0+distance));out.hit=vec4f(normal,distance);
  // Bit64: generic raster motion. Bit16: radiance needs late atmospheric transport.
  // Generic raster has no sphere ID: spare negative A encodes its roughness.
  out.material=vec4f(motion,80.0,-2.0-clamp(frame.lightDirection.w,.04,1.0));return out;
}
