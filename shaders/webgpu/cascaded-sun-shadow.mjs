import { createStaticSunShadowLookupWGSL } from './static-sun-shadow.mjs';

/** CPU contract oracle, NOT GPU validation. q is near WebGPU NDC. */
export function focusedSunShadowWeight(q, size, borderTexels = 1, blendTexels = 8) {
  if (q.length !== 3 || !q.every(Number.isFinite) || q[2] < 0 || q[2] > 1
    || size.length !== 2 || !size.every(v => Number.isFinite(v) && v > 0)
    || !Number.isFinite(borderTexels) || !Number.isFinite(blendTexels)) return 0;
  const edge = Math.min((1 - Math.abs(q[0])) * size[0] / 2, (1 - Math.abs(q[1])) * size[1] / 2);
  const t = Math.max(0, Math.min(1, (edge - Math.max(1, borderTexels)) / Math.max(1, blendTexels)));
  return t * t * (3 - 2 * t);
}

/** Binding-free optional helper. Include the existing lookup once, or pass
 * includeStaticLookup:false if already composed. Matrices/position are in the
 * SAME fixed mesh-local metres; biases are distances along the Sun ray.
 * Return value multiplies DIRECT SUN ONLY, never ambient/sky/HDR. This retains
 * contact (no enlarged kernel): blending changes map selection, not tap radius.
 * Both maps must be freshly encoded before consumers; nearEnabled=false falls
 * back to far. sunEnabled=false bypasses both maps (including below horizon).
 * Optional depth32float near1024 = 4 MiB; far2048 remains unchanged. */
export function createCascadedSunShadowLookupWGSL({ includeStaticLookup = true } = {}) {
  if (typeof includeStaticLookup !== 'boolean') throw TypeError('Explicit lookup composition boolean required');
  return (includeStaticLookup ? createStaticSunShadowLookupWGSL() : '') + `
fn focusedSunShadowWeight(q:vec3f,size:vec2u,borderTexels:f32,blendTexels:f32)->f32{
 if(!all(q==q)||!(q.z>=0.0&&q.z<=1.0)||any(size==vec2u(0u))){return 0.0;}
 let edge=min((1.0-abs(q.x))*f32(size.x)*0.5,(1.0-abs(q.y))*f32(size.y)*0.5);
 let border=max(1.0,borderTexels);
 return smoothstep(border,border+max(1.0,blendTexels),edge);
}
fn cascadedSunShadowVisibility(farMap:texture_depth_2d,nearMap:texture_depth_2d,
 farMatrix:mat4x4f,nearMatrix:mat4x4f,localPosition:vec3f,biasMeters:vec2f,
 sunEnabled:bool,nearEnabled:bool,borderTexels:f32,blendTexels:f32)->f32{
 if(!sunEnabled){return 1.0;}
 let farVisibility=staticSunShadowVisibility(farMap,farMatrix,localPosition,biasMeters.x);
 if(!nearEnabled){return farVisibility;}
 let clip=nearMatrix*vec4f(localPosition,1.0);
 if(!(clip.w>0.0)){return farVisibility;}
 let weight=focusedSunShadowWeight(clip.xyz/clip.w,textureDimensions(nearMap),borderTexels,blendTexels);
 if(!(weight>0.0)){return farVisibility;}
 let nearVisibility=staticSunShadowVisibility(nearMap,nearMatrix,localPosition,biasMeters.y);
 return mix(farVisibility,nearVisibility,weight);
}
`;
}
