// OFF dispatch-only policy. Admission pins source through the existing fusion transform.
import {fuseDirectShadowQueryPhases} from './direct-shadow-phase-fusion.mjs';

function same(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a).sort(),other=Object.keys(b).sort();
  return keys.length===other.length&&keys.every((key,i)=>key===other[i]&&same(a[key],b[key]));
}
const admitted=new WeakSet();

export function getDirectShadowPhaseFusionDepthRules(laneGraph,fusedGraph,selector){
  const expected=fuseDirectShadowQueryPhases(laneGraph,selector);
  if(!same(expected.manifest,fusedGraph?.manifest)||!same(expected.files,fusedGraph?.files))
    throw Error('Hard-depth fusion source/manifest drift');
  const m=expected.manifest;
  if(m.bytesPerPixel!==240||m.recordType!=='DirectCompactPixel'||m.recordsPerPixel
    ||!same(m.workgroupSize,[8,8,1])||m.entryPoint!=='directMain'
    ||!same(m.retainedResourceGroups,[0,1])
    ||!same(m.binding,{group:2,binding:0,prepare:'read_write',lighting:'read_write',compose:'read',solarLighting:'read_write',solarVisibility:'read_write'})
    ||!same(m.tileABI,{group:2,binding:1,type:'uniform',bytes:16,dynamicOffset:true,
      fields:['localOriginX','localOriginY','width','height'],defaultExtent:[128,128]}))
    throw Error('Hard-depth fusion ABI drift');
  const stages=new Map(m.stageCatalog.map(stage=>[stage.id,stage]));
  const stageIds=Object.freeze([...m.executionStageIds]);
  const defaultDepths=Object.freeze(stageIds.map(id=>stages.get(id).workgroupsZ??1));
  const rules=Object.freeze({version:1,stageIds,defaultDepths});
  admitted.add(rules);return rules;
}

export function resolveDirectShadowPhaseFusionDepths(rules,input){
  if(!admitted.has(rules))throw TypeError('Admitted hard-depth rules required');
  const mode=typeof input==='number'?Math.fround(input):NaN;
  const hard=Number.isFinite(mode)&&mode<.5;
  return Object.freeze(rules.defaultDepths.map((depth,i)=>
    hard&&rules.stageIds[i]==='directShadowQuery'?1:depth));
}

export function createDirectShadowPhaseFusionDepthResolver(laneGraph,fusedGraph,selector){
  const rules=getDirectShadowPhaseFusionDepthRules(laneGraph,fusedGraph,selector);
  return mode=>resolveDirectShadowPhaseFusionDepths(rules,mode);
}
