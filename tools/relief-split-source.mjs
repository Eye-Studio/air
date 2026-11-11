import vm from 'node:vm';
import {reliefFieldGpuLibrary} from './relief-field-gpu-probe.mjs';
import {reliefQueryStagesWgsl} from '../shaders/webgpu/relief-query-stages.mjs';
export const reliefSplitEntries=Object.freeze({radial:'airReliefRadialStage',point:'airReliefPointStage',parent:'airReliefParentStage',compose:'airReliefComposeStage'});
export function reliefSplitSources(canonical,selector){
  const window={};vm.runInNewContext(selector,{window});
  const source=reliefFieldGpuLibrary(canonical,selector)+'\n'+reliefQueryStagesWgsl;
  return Object.fromEntries(Object.entries(reliefSplitEntries).map(([k,entry])=>[k,window.EngineWgslModuleSelector.selectStageModuleSource(source,entry)]));
}
