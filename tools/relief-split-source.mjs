import vm from 'node:vm';
import {reliefFieldGpuLibrary} from './relief-field-gpu-probe.mjs';
import {reliefQueryStagesWgsl} from '../shaders/webgpu/relief-query-stages.mjs';
import {reliefCellBoundsWgsl} from '../shaders/webgpu/relief-cell-bounds.mjs';
import {reliefParentDiagnosticWgsl} from '../shaders/webgpu/relief-parent-diagnostic.mjs';
export const reliefSplitEntries=Object.freeze({radial:'airReliefRadialStage',point:'airReliefPointStage',parent:'airReliefParentStage',compose:'airReliefComposeStage'});
export function reliefSplitSources(canonical,selector,{cellTightening=false,diagnostics=false}={}){
  const window={};vm.runInNewContext(selector,{window});
  let source=reliefFieldGpuLibrary(canonical,selector)+'\n'+reliefQueryStagesWgsl;
  if(cellTightening){
    const replace=(from,to)=>{if(!source.includes(from))throw new Error('Missing cell source anchor');source=source.replace(from,to);};
    replace('var height=airIvMixRawRange(airIvMixRawRange(raw));','var height=airReliefCellBounds(base,ix,iy,airIvMixRawRange(airIvMixRawRange(raw)));');
    replace('let coarse=airParentGridBilinear(parentBase,rect,budget);','let coarse=airReliefCellBounds(parentBase,coordinates.x,coordinates.rawY,airParentGridBilinear(parentBase,rect,budget));');
    replace('let fine=airParentGridBilinear(fineBase,fineRect,budget);','let fine=airReliefCellBounds(fineBase,cx,cy,airParentGridBilinear(fineBase,fineRect,budget));');
    source+='\n'+reliefCellBoundsWgsl;
  }
  const entries={...reliefSplitEntries};
  if(diagnostics){source+='\n'+reliefParentDiagnosticWgsl;entries.diagnostic='airReliefParentDiagnostic';}
  return Object.fromEntries(Object.entries(entries).map(([k,entry])=>[k,window.EngineWgslModuleSelector.selectStageModuleSource(source,entry)]));
}
