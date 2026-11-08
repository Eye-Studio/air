import {createLocalFogVolumeWGSL} from './local-fog-volume.mjs';
/** Constant incident-radiance single-scattering approximation; no multiple
 * scattering or shadowed volumetric lighting claim. Linear HDR, alpha exact. */
export function createLocalFogComposeWGSL(){return createLocalFogVolumeWGSL()+`
struct FogFrame { rect:vec4u, origin:vec4f, forward:vec4f, right:vec4f, up:vec4f, optics:vec4f, source:vec4f, reserved:vec4f, };
@group(0) @binding(0) var<uniform> frame:FogFrame;
@group(0) @binding(1) var image:texture_2d<f32>;
@group(0) @binding(2) var depth:texture_2d<f32>;
@group(0) @binding(3) var output:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn localFogComposeMain(@builtin(global_invocation_id) gid:vec3u){
 if(gid.z!=0u||any(gid.xy>=frame.rect.zw)){return;}
 let p=vec2i(frame.rect.xy+gid.xy);let color=textureLoad(image,p,0);
 let uv=(vec2f(gid.xy)+.5-.5*vec2f(frame.rect.zw))/f32(frame.rect.w)*vec2f(1.0,-1.0);
 let scale=frame.optics.x;let cosine=inverseSqrt(1.0+dot(uv,uv)*scale*scale);
 let direction=(frame.forward.xyz+scale*(uv.x*frame.right.xyz+uv.y*frame.up.xyz))*cosine;
 let metric=textureLoad(depth,p,0).w;let distance=select(frame.optics.w,metric,metric>0.0);
 let tau=localFogOpticalDepth(frame.origin.xyz,direction,distance,frame.optics.y,frame.optics.z);
 let transmission=exp(-tau);
 textureStore(output,p,vec4f(color.rgb*transmission+frame.source.rgb*(1.0-transmission),color.a));
}
`;}
