import {RIGID_PRO_SURFACE_WGSL} from './rigid-pro-surface.mjs';
import {RIGID_BRDF_WGSL} from './rigid-surface.mjs';
import {applyPrimaryRayPlaneDepth} from './primary-ray-plane-depth.mjs';

/** Static unlit primary geometry. Same 32-byte MRT budget,416B frame and mesh
 * layout as the late rigid pass, but these are MATERIAL outputs, never HDR. */
export function createRigidPrimaryWGSL({scaledMetricDepth=false,planetMaterial=false,rayPlaneDepth=false}={}){
 if(typeof scaledMetricDepth!=='boolean')throw TypeError('Explicit metric-depth capability required');
 if(typeof planetMaterial!=='boolean')throw TypeError('Explicit planet material capability required');
 if(typeof rayPlaneDepth!=='boolean')throw TypeError('Explicit ray-plane depth capability required');
 if(rayPlaneDepth&&(!planetMaterial||scaledMetricDepth))throw Error('Ray-plane depth requires metre planetary primary');
 const marker=RIGID_BRDF_WGSL;
 if(RIGID_PRO_SURFACE_WGSL.split(marker).length!==2)throw Error('Shared rigid vertex boundary changed');
 const vertex=RIGID_PRO_SURFACE_WGSL.slice(0,RIGID_PRO_SURFACE_WGSL.indexOf(marker));
 let source=vertex+`
struct PrimaryOutput { @location(0) albedo:vec4f, @location(1) hit:vec4f, @location(2) material:vec4f, };
@fragment fn fsMain(input:Surface)->PrimaryOutput {
 let distance=length(input.position-frame.camera.xyz);
 let sceneDistance=textureLoad(sceneHit,vec2i(input.clip.xy),0).w;
 if(sceneDistance>0.0 && distance>sceneDistance+0.003){discard;}
 let albedo=textureSample(colorMap,colorSampler,input.uv).rgb;
 var out:PrimaryOutput;
 out.albedo=vec4f(albedo,frame.ambient.w);
 out.hit=vec4f(normalize(input.normal),distance);
 // Bit128: static raster MATERIAL; not bit16 late-lit repair/bit64 motion.
 out.material=vec4f(frame.lightDirection.w,frame.lightRadiance.w,128.0,-1.0);
 return out;
}
`;
 if(planetMaterial)source=source.replace('let albedo=textureSample(colorMap,colorSampler,input.uv).rgb;',
  'let albedo=textureSample(colorMap,colorSampler,input.uv).rgb*0.68;')
  .replace('128.0,-1.0);','129.0,-1.0);');
 if(rayPlaneDepth)return applyPrimaryRayPlaneDepth(source);
 return scaledMetricDepth?source.replace('length(input.position-frame.camera.xyz)',
  '(length(input.position-frame.camera.xyz)*frame.camera.w)'):source;
}

/** Explicit Hit decoder for the new material contract. Caller declares Hit;
 * no textures/globals or change to the legacy mixed late-raster decoder. */
export function createRigidPrimaryHitDecodeWGSL(){return `
fn isStaticRasterPrimary(flags:f32)->bool{return flags==128.0||flags==129.0;}
fn decodeStaticRasterPrimary(h0:vec4f,h1:vec4f,h2:vec4f)->Hit{
 return Hit(h0.w,h0.xyz,h1.xyz,h1.w,h2.x,h2.y,select(0.0,1.0,h2.z==129.0),0.0,0.0,0.0,vec2f(0.0),-1.0);
}
`;}
