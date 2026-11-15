import {createPackedReliefSurface} from './packed-relief-surface.mjs';
import {prepareAdaptivePackedReliefTile} from './packed-relief-tile-adaptive.mjs';

const keys=['initialSegments','targetErrorMeters','maxTriangles','maxSampleCalls','maxRounds',
  'maxIterations','tolerance','maxLocalMeters'];

/** Shared CPU worker payload. No renderer, physics or GPU publication authority. */
export function preparePackedReliefRequest({generation,packet,frame,latitude,longitude,policy={}}={}){
  if(!Number.isSafeInteger(generation)||generation<1)throw RangeError('Positive terrain generation required');
  if(!policy||typeof policy!=='object'||Object.keys(policy).some(k=>!keys.includes(k)))
    throw TypeError('Explicit bounded terrain preparation policy required');
  const result=prepareAdaptivePackedReliefTile({surface:createPackedReliefSurface(packet),frame,latitude,longitude,...policy});
  return {generation,result};
}

export function packedReliefResultTransfers(reply){
  const mesh=reply?.result?.tile?.mesh;
  return mesh?[...new Set(Object.values(mesh).filter(ArrayBuffer.isView).map(a=>a.buffer))]:[];
}
