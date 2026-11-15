import {RASTER_SEED_FRAME_FIELDS,RASTER_SEED_META_BYTES} from '../../engine/render/raster-seed-frame.mjs';
import {withRasterSeededPrimary,RASTER_SEED_VALIDATION_WGSL} from './raster-seeded-primary.mjs';

export function rasterSeedLayoutEntries(visibility=4){
  return [{binding:0,visibility,buffer:{type:'uniform',minBindingSize:RASTER_SEED_META_BYTES}},
    ...[1,2,3].map(binding=>({binding,visibility,texture:{sampleType:'unfilterable-float'}}))];
}

export function createRasterSeedReaderWGSL(){
  const fields=RASTER_SEED_FRAME_FIELDS.map((_,i)=>` frame${i}:vec4u,`).join('\n');
  const compare=RASTER_SEED_FRAME_FIELDS.map(([name],i)=>`any(bitcast<vec4u>(u.${name})!=rasterSeedMeta.frame${i})`).join('||\n    ');
  return `
struct RasterSeedMeta { extent:vec4u, viewport:vec4u,
${fields}
};
@group(2) @binding(0) var<uniform> rasterSeedMeta:RasterSeedMeta;
@group(2) @binding(1) var rasterSeedHit:texture_2d<f32>;
@group(2) @binding(2) var rasterSeedAlbedo:texture_2d<f32>;
@group(2) @binding(3) var rasterSeedMaterial:texture_2d<f32>;
fn rasterTerrainSeedAt(pixel:vec2i,dims:vec2u)->Hit{
 if(rasterSeedMeta.extent.z!=1u||rasterSeedMeta.extent.w!=0u||any(rasterSeedMeta.extent.xy!=dims)
   ||any(textureDimensions(rasterSeedHit)!=dims)||any(textureDimensions(rasterSeedAlbedo)!=dims)||any(textureDimensions(rasterSeedMaterial)!=dims)
   ||any(rasterSeedMeta.viewport!=vec4u(u32(u.resolutionEyeTime.z),0u,vec2u(uResolution())))
   ||any(pixel<vec2i(rasterSeedMeta.viewport.xy))||any(vec2u(pixel)>=rasterSeedMeta.viewport.xy+rasterSeedMeta.viewport.zw)
   ||uAperture()!=0.0||${compare}){return makeHit();}
 let h=textureLoad(rasterSeedHit,pixel,0);let a=textureLoad(rasterSeedAlbedo,pixel,0);let m=textureLoad(rasterSeedMaterial,pixel,0);
 if(m.z!=129.0||m.w != -1.0){return makeHit();}
 return Hit(h.w,h.xyz,a.xyz,m.y,m.x,a.w,1.0,0.0,0.0,0.0,vec2f(0.0),-1.0);
}
`;
}

/** Separate covered-object and canonical-fallback modules. No default registry
 * activation; callers must provide immutable seed targets and matching frame. */
export function createRasterSeedDispatches(source,selector){
  if(typeof selector?.functionRange!=='function'||typeof selector.selectStageModuleSource!=='function'||/@group\(2\)/.test(source))
    throw TypeError('Exclusive canonical primary module and selector required');
  const main=selector.functionRange(source,'traceMain').text;
  const trace='  let hit = traceScene(camPos, rd);\n  storePrimaryHit(pixel, hit);';
  const uv='  let baseUv = proScreenUv(pixel, dims);';
  if(main.split(trace).length!==2||main.split(uv).length!==2)throw Error('Canonical primary entry drift');
  const reader=createRasterSeedReaderWGSL();
  const covered=main.replace('fn traceMain(', 'fn traceRasterCoveredMain(').replace(trace,
    '  let seed = rasterTerrainSeedAt(pixel,dims);\n  let result = traceCoveredPrimaryWithTerrainSeed(camPos,rd,seed,true);\n  if(result.resolved){storePrimaryHit(pixel,result.hit);}');
  const fallback=main.replace('fn traceMain(', 'fn traceRasterFallbackMain(').replace(uv,
    '  let seed = rasterTerrainSeedAt(pixel,dims);\n  if(rasterSeedValid(seed)){return;}\n'+uv);
  const full=withRasterSeededPrimary(source,selector.functionRange);
  return Object.freeze({
    covered:selector.selectStageModuleSource(full+reader+'\n@compute @workgroup_size(8,8)\n'+covered,'traceRasterCoveredMain'),
    fallback:selector.selectStageModuleSource(source+RASTER_SEED_VALIDATION_WGSL+reader+'\n@compute @workgroup_size(8,8)\n'+fallback,'traceRasterFallbackMain'),
    coveredEntry:'traceRasterCoveredMain',fallbackEntry:'traceRasterFallbackMain',metadataBytes:RASTER_SEED_META_BYTES
  });
}
