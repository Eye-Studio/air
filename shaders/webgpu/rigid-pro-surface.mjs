import {RIGID_BRDF_WGSL} from './rigid-surface.mjs';
import {createStaticSunShadowReceiverWGSL} from './static-sun-shadow.mjs';
import {createCascadedSunShadowReceiverWGSL} from './cascaded-sun-shadow-receiver.mjs';
export const RIGID_PRO_SURFACE_WGSL=`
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
${RIGID_BRDF_WGSL}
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
`;

export function createRigidProSurfaceWGSL({staticSunShadows=false,cascadedSunShadows=false}={}){
 if(typeof staticSunShadows!=='boolean')throw TypeError('Explicit static sunlight shadow capability required');
 if(typeof cascadedSunShadows!=='boolean'||cascadedSunShadows&&!staticSunShadows)throw TypeError('Cascaded shadows require static Sun shadows');
 if(!staticSunShadows)return RIGID_PRO_SURFACE_WGSL;
 const site='clamp(frame.lightDirection.w,.04,1.0),frame.lightRadiance.rgb,frame.ambient.rgb)';
 if(RIGID_PRO_SURFACE_WGSL.split(site).length!==2)throw Error('Rigid direct solar boundary changed');
 return RIGID_PRO_SURFACE_WGSL.replace(site,
  'clamp(frame.lightDirection.w,.04,1.0),frame.lightRadiance.rgb*staticSunVisibility(input.position),frame.ambient.rgb)')
  +(cascadedSunShadows?createCascadedSunShadowReceiverWGSL(1):createStaticSunShadowReceiverWGSL(1));
}
