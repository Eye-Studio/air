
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

struct StaticSunShadowReceiver { localToShadow:mat4x4f, inputToLocal:mat4x4f, params:vec4f, }
@group(0) @binding(0) var<uniform> staticSunReceiver:StaticSunShadowReceiver;
@group(0) @binding(1) var staticSunMap:texture_depth_2d;
fn staticSunVisibility(inputPosition:vec3f)->f32{
 if(staticSunReceiver.params.x<0.5){return 1.0;}
 let local=staticSunReceiver.inputToLocal*vec4f(inputPosition,1.0);
 return staticSunShadowVisibility(staticSunMap,staticSunReceiver.localToShadow,local.xyz,staticSunReceiver.params.y);
}

@group(1) @binding(0) var<storage,read> positions:array<vec4f>;
@group(1) @binding(1) var<storage,read_write> visibility:array<f32>;
@compute @workgroup_size(64) fn probe(@builtin(global_invocation_id) id:vec3u){
 if(id.x<arrayLength(&positions)){visibility[id.x]=staticSunVisibility(positions[id.x].xyz);}
}