import {createLocalFogVolumeWGSL} from './local-fog-volume.mjs';
import {createLocalFogLightingWGSL} from './local-fog-lighting.mjs';
import {createStaticSunShadowReceiverWGSL} from './static-sun-shadow.mjs';
import {createCascadedSunShadowReceiverWGSL} from './cascaded-sun-shadow-receiver.mjs';
import {createLocalFogRayWGSL} from './local-fog-ray.mjs';
/** Analytic extinction and bounded solar single scattering, before optics.
 * Optional real-mesh Sun visibility; no multiple scattering. Alpha exact. */
export function createLocalFogComposeWGSL({staticSunShadows=false,cascadedSunShadows=false,preparedView=false}={}){
 if(typeof cascadedSunShadows!=='boolean'||cascadedSunShadows&&!staticSunShadows)throw TypeError('Cascaded fog shadows require static Sun shadows');
 if(typeof preparedView!=='boolean')throw TypeError('Explicit prepared fog ray capability required');
 const source=createLocalFogVolumeWGSL({analyticCore:preparedView})+(preparedView?createLocalFogRayWGSL({analyticCore:true}):'')+createLocalFogLightingWGSL({staticSunShadows,preparedView})
 +(staticSunShadows?(cascadedSunShadows?createCascadedSunShadowReceiverWGSL(1):createStaticSunShadowReceiverWGSL(1)):'')+`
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
 let mu=(frame.forward.w+scale*(uv.x*frame.right.w+uv.y*frame.up.w))*cosine;
 let scatter=localFogScatter(frame.origin.xyz,direction,distance,frame.optics.y,frame.optics.z,
   frame.reserved.xyz,frame.reserved.w,frame.source.w,mu);
 textureStore(output,p,vec4f(color.rgb*transmission+frame.source.rgb*(1.0-transmission)+scatter,color.a));
}
`;
 if(!preparedView)return source;
 let result=source;
 for(const [site,replacement]of [
  ['let tau=localFogOpticalDepth(frame.origin.xyz,direction,distance,frame.optics.y,frame.optics.z);',
   'let fogRay=prepareLocalFogRay(frame.origin.xyz,direction,distance,frame.optics.y,frame.optics.z);\n let tau=localFogPreparedTotal(fogRay);'],
  ['frame.reserved.xyz,frame.reserved.w,frame.source.w,mu);','frame.reserved.xyz,frame.reserved.w,frame.source.w,mu,fogRay);'],
 ]){
  if(result.split(site).length!==2)throw Error('Fog prepared composition boundary changed');
  result=result.replace(site,replacement);
 }
 return result;
}
