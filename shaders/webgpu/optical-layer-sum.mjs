/** Add physical radiance components after independent reconstruction. Count is
 * not opacity; invalid/unequal counts fail closed rather than weighting colors. */
export function createOpticalLayerSumWGSL(){return `
@group(0) @binding(0) var base:texture_2d<f32>;
@group(0) @binding(1) var reflection:texture_2d<f32>;
@group(0) @binding(2) var result:texture_storage_2d<rgba32float,write>;
@compute @workgroup_size(8,8) fn opticalLayerSumMain(@builtin(global_invocation_id) gid:vec3u){
 if(gid.z!=0u||any(gid.xy>=textureDimensions(result))){return;}
 let p=vec2i(gid.xy);textureStore(result,p,vec4f(0.0));
 if(any(textureDimensions(base)!=textureDimensions(result))||any(textureDimensions(reflection)!=textureDimensions(result))){return;}
 let b=textureLoad(base,p,0);let r=textureLoad(reflection,p,0);
 if(!(b.w>=4.0)||b.w!=r.w||floor(b.w)!=b.w||!all(abs(b)<vec4f(1.0e18))||!all(abs(r)<vec4f(1.0e18))){return;}
 textureStore(result,p,vec4f(b.rgb+r.rgb,b.w));
}
`;}
