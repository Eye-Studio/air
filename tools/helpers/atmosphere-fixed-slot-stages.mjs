import {buildAtmosphereRequestGather} from './atmosphere-request-gather.mjs';
import {buildAtmosphereScalarQueryStage} from './atmosphere-scalar-query-stage.mjs';
function once(source,from,to){if(source.split(from).length!==2)throw Error('Fixed-slot source drift');return source.replace(from,to);}

/** OFF gather/query/resolve candidate. Never bind gather output as final display. */
export function buildAtmosphereFixedSlotStages(source,{selector}={}) {
  const built=buildAtmosphereRequestGather(source,{selector,tiled:true,fixedSlots:true});
  const original='        visible = !(intersectGravityBody(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir) > 0.0);';
  const gather=once(built.source,original,'        visible = true;');
  let resolve=once(built.source,'        qaRequestGatherPublish(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir, u32(i));','');
  resolve=once(resolve,original,'        visible = !(qaAtmosphereResolvedQuery(samplePos + sunUp * SURFACE_RAY_BIAS, sunDir, u32(i)) > 0.0);');
  resolve+=`
fn qaAtmosphereQueryFallback(ro: vec3f, rd: vec3f) -> f32 {
  atomicAdd(&qaRequestGatherControl.fallback,1u);
  return intersectGravityBody(ro,rd);
}
fn qaAtmosphereResolvedQuery(ro: vec3f,rd: vec3f,sample: u32) -> f32 {
  // Upper16 bits count attempts; lower16 count fallbacks. Host admits <65536 each per tile.
  atomicAdd(&qaRequestGatherControl.fallback,65536u);
  let ordinal=qaRequestGatherNext;qaRequestGatherNext+=1u;
  let pixelCapacity=arrayLength(&qaRequestGatherControl.records)/12u;
  if (qaRequestGatherControl.tile.z == 0u || qaRequestGatherControl.tile.z > pixelCapacity) { return qaAtmosphereQueryFallback(ro,rd); }
  if (qaRequestGatherControl.tile.w == 0u || qaRequestGatherControl.tile.w > pixelCapacity/qaRequestGatherControl.tile.z) { return qaAtmosphereQueryFallback(ro,rd); }
  let base=vec2u(proPixelCoord(vec3u(qaRequestGatherControl.tile.xy,0u)));
  if (ordinal >= 12u || any(qaRequestGatherPixel < base)
      || any(qaRequestGatherPixel-base >= qaRequestGatherControl.tile.zw)) { return qaAtmosphereQueryFallback(ro,rd); }
  let local=qaRequestGatherPixel-base;
  let slot=(local.y*qaRequestGatherControl.tile.z+local.x)*12u+ordinal;
  if (slot >= arrayLength(&qaRequestGatherControl.records)) { return qaAtmosphereQueryFallback(ro,rd); }
  let record=qaRequestGatherControl.records[slot];let epoch=qaRequestGatherControl.epoch;
  let value=bitcast<f32>(record.reserved.z);
  if (epoch == 0u || record.reserved.y != epoch || record.reserved.w != epoch
      || record.reserved.x != ordinal || record.identity.w != 0x41514752u
      || record.identity.z != sample || any(record.identity.xy != qaRequestGatherPixel)
      || any(bitcast<vec3u>(record.origin.xyz) != bitcast<vec3u>(ro))
      || any(bitcast<vec3u>(record.direction.xyz) != bitcast<vec3u>(rd))
      || !(abs(value) <= 3.4e38)) { return qaAtmosphereQueryFallback(ro,rd); }
  return value;
}
`;
  return {gather:selector.selectStageModuleSource(gather,'atmosphereMain'),
    query:buildAtmosphereScalarQueryStage(source,{selector,tiled:true,fixedSlots:true}).source,
    resolve:selector.selectStageModuleSource(resolve,'atmosphereMain'),controlBytes:32,recordBytes:64};
}
