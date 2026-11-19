/** The only vertex attribute consumed by the depth pass. Reuse the ACTUAL
 * indexed rigid mesh buffers (position/normal/UV = 32B); never collision boxes.
 * Host supplies depth32float, clear=1, compare='less', triangle-list. Use no
 * culling for two-sided grass; front-face policy must be qualified by the host. */
export const STATIC_SUN_SHADOW_VERTEX_LAYOUT = Object.freeze({ arrayStride: 32,
  attributes: Object.freeze([Object.freeze({ shaderLocation: 0, offset: 0, format: 'float32x3' })]) });

/** Opt-in per-instance local-metre offsets [east, up, -north], 16B stride.
 * Canonical no-instance depth path never binds this layout. */
export const STATIC_SUN_SHADOW_INSTANCE_LAYOUT = Object.freeze({
  arrayStride: 16,
  stepMode: 'instance',
  attributes: Object.freeze([Object.freeze({ shaderLocation: 1, offset: 0, format: 'float32x3' })]),
});

/** Bounded QA tile placements (matches FOREST_TILE_LOD_MAX_TILES). */
export const STATIC_SUN_SHADOW_MAX_INSTANCES = 16;

export const STATIC_SUN_SHADOW_DEPTH_WGSL = `
struct StaticSunShadowFrame { localToShadow:mat4x4f, }
@group(0) @binding(0) var<uniform> staticSunFrame:StaticSunShadowFrame;
@vertex fn staticSunShadowVertex(@location(0) position:vec3f)->@builtin(position) vec4f{
 return staticSunFrame.localToShadow*vec4f(position,1.0);
}
`;

/** Opt-in instanced depth: same light matrix, position + compact local offset. */
export const STATIC_SUN_SHADOW_INSTANCE_DEPTH_WGSL = `
struct StaticSunShadowFrame { localToShadow:mat4x4f, }
@group(0) @binding(0) var<uniform> staticSunFrame:StaticSunShadowFrame;
@vertex fn staticSunShadowVertex(@location(0) position:vec3f,@location(1) instanceOffset:vec3f)->@builtin(position) vec4f{
 return staticSunFrame.localToShadow*vec4f(position+instanceOffset,1.0);
}
`;

/** Resource-parameter-only helper: no binding numbers or shared GPU ABI changes.
 * Positions are in the caster mesh's local METRES, never world F32. Bias is a
 * nonnegative distance along the Sun ray, not a normalized-depth magic constant.
 * Apply returned visibility to the direct solar contribution ONLY, not HDR/sky.
 * Caller bypasses this function if the frame is disabled or the map is absent. */
export function createStaticSunShadowLookupWGSL() { return `
fn staticSunShadowVisibility(shadowMap:texture_depth_2d,localToShadow:mat4x4f,
 localPosition:vec3f,biasMeters:f32)->f32{
 let clip=localToShadow*vec4f(localPosition,1.0);
 if(!(clip.w>0.0)||!all(abs(clip.xyz)<=vec3f(clip.w))||!(clip.z>=0.0)){return 1.0;}
 let q=clip.xyz/clip.w;
 let size=textureDimensions(shadowMap);
 if(any(size==vec2u(0u))){return 1.0;}
 // WebGPU raster viewport maps positive NDC Y toward smaller texture rows.
 let uv=q.xy*vec2f(0.5,-0.5)+vec2f(0.5);
 let pixel=uv*vec2f(size)-vec2f(0.5);let base=vec2i(floor(pixel));let blend=fract(pixel);
 let depthScale=length(vec3f(localToShadow[0].z,localToShadow[1].z,localToShadow[2].z));
 let receiver=q.z-max(0.0,biasMeters)*depthScale;
 var visibility=0.0;
 for(var y=0i;y<2i;y++){for(var x=0i;x<2i;x++){
   let tap=base+vec2i(x,y);
   let weight=select(1.0-blend.x,blend.x,x==1i)*select(1.0-blend.y,blend.y,y==1i);
   var lit=1.0;
   if(all(tap>=vec2i(0i))&&all(tap<vec2i(size))){
     lit=select(0.0,1.0,receiver<=textureLoad(shadowMap,tap,0));
   }
   visibility+=lit*weight;
 }}
 return visibility;
}
`; }

/** Optional query contract for ray consumers. x=0 means UNKNOWN, not clear.
 * Caller must separately certify that the map contains every relevant caster
 * along the Sun ray, and matches the current geometry/Sun generation. */
export function createCoveredStaticSunShadowLookupWGSL(){return createStaticSunShadowLookupWGSL()+`
fn coveredStaticSunShadowVisibility(shadowMap:texture_depth_2d,localToShadow:mat4x4f,
 localPosition:vec3f,biasMeters:f32,completeCasterDomain:bool)->vec2f{
 let unknown=vec2f(0.0,1.0);
 if(!completeCasterDomain){return unknown;}
 let clip=localToShadow*vec4f(localPosition,1.0);
 if(any((bitcast<vec4u>(clip)&vec4u(0x7f800000u))==vec4u(0x7f800000u))
   ||!(clip.w>0.0)||!(clip.z>=0.0)||clip.z>clip.w){return unknown;}
 if((bitcast<u32>(biasMeters)&0x7f800000u)==0x7f800000u||biasMeters<0.0){return unknown;}
 let size=textureDimensions(shadowMap);
 if(any(size<vec2u(2u))){return unknown;}
 let q=clip.xyz/clip.w;
 if(!all(abs(q.xy)<=vec2f(1.0))){return unknown;}
 let uv=q.xy*vec2f(0.5,-0.5)+vec2f(0.5);
 let base=vec2i(floor(uv*vec2f(size)-vec2f(0.5)));
 // No border-tap substitution: every tap must be represented by the map.
 if(any(base<vec2i(0))||any(base+vec2i(1)>=vec2i(size))){return unknown;}
 let scale=length(vec3f(localToShadow[0].z,localToShadow[1].z,localToShadow[2].z));
 let biasDepth=biasMeters*scale;
 if(!(scale>0.0)||(bitcast<u32>(scale)&0x7f800000u)==0x7f800000u
   ||(bitcast<u32>(biasDepth)&0x7f800000u)==0x7f800000u){return unknown;}
 for(var y=0i;y<2i;y++){for(var x=0i;x<2i;x++){
   let depth=textureLoad(shadowMap,base+vec2i(x,y),0);
   if(!(depth>=0.0&&depth<=1.0)){return unknown;}
 }}
 let value=staticSunShadowVisibility(shadowMap,localToShadow,localPosition,biasMeters);
 if(!(value>=0.0&&value<=1.0)){return unknown;}
 return vec2f(1.0,value);
}
`;}

export function staticSunShadowReceiverEntries(visibility){
 if(![2,4,6].includes(visibility))throw RangeError('Shadow receiver visibility');
 return[{binding:0,visibility,buffer:{type:'uniform',minBindingSize:144}},
  {binding:1,visibility,texture:{sampleType:'depth',viewDimension:'2d',multisampled:false}}];
}

export function createStaticSunShadowReceiverWGSL(group=1){
 if(!Number.isInteger(group)||group<0||group>3)throw RangeError('Shadow receiver bind group');
 return createStaticSunShadowLookupWGSL()+`
struct StaticSunShadowReceiver { localToShadow:mat4x4f, inputToLocal:mat4x4f, params:vec4f, }
@group(${group}) @binding(0) var<uniform> staticSunReceiver:StaticSunShadowReceiver;
@group(${group}) @binding(1) var staticSunMap:texture_depth_2d;
fn staticSunVisibility(inputPosition:vec3f)->f32{
 if(staticSunReceiver.params.x<0.5){return 1.0;}
 let local=staticSunReceiver.inputToLocal*vec4f(inputPosition,1.0);
 return staticSunShadowVisibility(staticSunMap,staticSunReceiver.localToShadow,local.xyz,staticSunReceiver.params.y);
}
`;
}
