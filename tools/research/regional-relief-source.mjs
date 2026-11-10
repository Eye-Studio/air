import {specializeRegionalReliefSource} from '../../shaders/webgpu/regional-relief-source.mjs';
export {specializeRegionalReliefSource};
export {assertRegionalReliefPacket} from '../../engine/terrain/relief-source-capability.mjs';

// Retained experiment adapter. Runtime uses the shared manifest capability.
export function specializeRegionalDirect(graph,{functionRange,selectStageModuleSource}={}){
  if(typeof functionRange!=='function'||typeof selectStageModuleSource!=='function'
      ||graph?.manifest?.bytesPerPixel!==16||graph.manifest.primaryWater!==false)
    throw Error('Regional Direct requires ordinary dry graph and canonical selectors');
  const files=Object.fromEntries(Object.entries(graph.files).map(([name,source])=>[name,
    source.includes('fn globalReliefHeaderOk(')
      ?selectStageModuleSource(specializeRegionalReliefSource(source,functionRange),'directMain'):source]));
  return {...graph,files,manifest:{...graph.manifest,regionalReliefSource:{version:1,primaryFine:true}}};
}
