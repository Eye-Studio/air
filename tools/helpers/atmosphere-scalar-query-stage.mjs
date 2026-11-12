import {buildAtmosphereRequestGather} from './atmosphere-request-gather.mjs';

/** OFF exact scalar baseline, not a certified interval visibility solver. */
export function buildAtmosphereScalarQueryStage(source,{selector,tiled=false}={}) {
  const gathered=buildAtmosphereRequestGather(source,{selector,tiled});
  const entry=`
@compute @workgroup_size(64) fn qaAtmosphereScalarQueries(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.y != 0u || gid.z != 0u) { return; }
  let slot=gid.x;
  if (slot >= min(atomicLoad(&qaRequestGatherControl.admitted), arrayLength(&qaRequestGatherControl.records))) { return; }
  let record=qaRequestGatherControl.records[slot];
  qaRequestGatherControl.records[slot].reserved.w=0u;
  let epoch=qaRequestGatherControl.epoch;
  if (epoch == 0u || record.reserved.y != epoch || record.identity.w != 0x41514752u || (record.identity.z & 0x7fffffffu) >= 12u) { return; }
  if (!all(abs(record.origin.xyz) <= vec3f(3.4e38)) || !all(abs(record.direction.xyz) <= vec3f(3.4e38))) { return; }
  let result=intersectGravityBody(record.origin.xyz, record.direction.xyz);
  if (!(abs(result) <= 3.4e38)) { return; }
  qaRequestGatherControl.records[slot].reserved=vec4u(record.reserved.xy,bitcast<u32>(result),epoch);
}
`;
  const selected=selector.selectStageModuleSource(gathered.source+entry,'qaAtmosphereScalarQueries');
  for(const match of selector.maskStageComments(selected).matchAll(/\bfn\s+(\w+)\s*\(/g)){
    if(match[1]==='qaAtmosphereScalarQueries')continue;
    if(selector.functionRange(selected,match[1]).text!==selector.functionRange(source,match[1]).text)
      throw Error('Scalar query stage changed canonical function '+match[1]);
  }
  return {source:selected,entryPoint:'qaAtmosphereScalarQueries',recordBytes:64,controlBytes:gathered.controlBytes};
}

export function buildAtmosphereScalarValidationStage(source,{selector,tiled=false}={}) {
  const gathered=buildAtmosphereRequestGather(source,{selector,tiled});
  const entry=`
@compute @workgroup_size(64) fn qaAtmosphereScalarValidate(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.y != 0u || gid.z != 0u) { return; }
  let slot=gid.x;
  if (slot >= min(atomicLoad(&qaRequestGatherControl.admitted),arrayLength(&qaRequestGatherControl.records))) { return; }
  let record=qaRequestGatherControl.records[slot];
  let epoch=qaRequestGatherControl.epoch;
  if (epoch == 0u || record.reserved.y != epoch || record.reserved.w != epoch
      || (record.identity.z & 0x80000000u) == 0u
      || bitcast<u32>(record.origin.w) != record.reserved.z) {
    atomicAdd(&qaRequestGatherControl.overflow,1u);
  }
}`;
  return {source:selector.selectStageModuleSource(gathered.source+entry,'qaAtmosphereScalarValidate'),entryPoint:'qaAtmosphereScalarValidate'};
}
