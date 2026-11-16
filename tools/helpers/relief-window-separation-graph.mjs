import {hoistReliefWindowSeparation} from '../../shaders/webgpu/relief-window-separation-hoist.mjs';
export function hoistDirectWindowSeparation(graph,selector){
  if(graph?.manifest?.recordType!=='DirectCompactPixel'||graph.manifest.bytesPerPixel!==16
      ||graph.manifest.windowSeparationHoist)throw Error('Ordinary compact Direct required');
  let changed=0;
  const files=Object.fromEntries(Object.entries(graph.files).map(([file,source])=>{
    if(!source.includes('fn intersectGlobalReliefDistance('))return[file,source];
    changed++;
    return[file,selector.selectStageModuleSource(
      hoistReliefWindowSeparation(source,selector.functionRange),'directMain')];
  }));
  if(!changed)throw Error('No canonical relief root in graph');
  return{...graph,files,manifest:{...structuredClone(graph.manifest),windowSeparationHoist:true}};
}
