import {buildPackedReliefTile} from './packed-relief-tile.mjs';

class SampleBudgetStop extends Error {}
const power=n=>Number.isSafeInteger(n)&&n>=1&&n<=256&&(n&(n-1))===0;

/** Bounded CPU preparation, OFF. A sampled target does not certify all points,
 * neighbouring LOD seams, ray visibility, physical contacts or runtime use. */
export function preparePackedReliefTileLOD({surface,frame,latitude,longitude,
  initialSegments=8,maxSegments=128,targetErrorMeters=.05,maxSampleCalls=250000,
  maxIterations=12,tolerance=1e-4,maxLocalMeters=65536}={}){
  if(!power(initialSegments)||!power(maxSegments)||maxSegments<initialSegments
    ||!Number.isFinite(targetErrorMeters)||targetErrorMeters<1e-4||targetErrorMeters>100
    ||!Number.isSafeInteger(maxSampleCalls)||maxSampleCalls<1||maxSampleCalls>2000000)
    throw RangeError('Bounded dyadic LOD and sampled error policy required');
  if(typeof surface?.samplePosition!=='function'||surface.referenceOnly!==true||surface.runtimeAdmitted!==false)
    throw TypeError('Explicit reference surface required');
  if(!Array.isArray(frame?.cameraPosition)||!Array.isArray(frame?.bodyCenter)
    ||!Array.isArray(latitude)||!Array.isArray(longitude))throw TypeError('Owned frame and geographic arrays required');
  const context=Object.freeze({cameraPosition:Object.freeze(frame.cameraPosition.slice()),bodyCenter:Object.freeze(frame.bodyCenter.slice()),
    bodyRadius:frame.bodyRadius,cameraHeight:frame.cameraHeight});
  const lat=Object.freeze(latitude.slice()),lon=Object.freeze(longitude.slice()),sample=surface.samplePosition.bind(surface);
  let calls=0;const levels=[];
  const boundedSurface=Object.freeze({referenceOnly:true,runtimeAdmitted:false,samplePosition(position,frame){
    if(calls>=maxSampleCalls)throw new SampleBudgetStop();calls++;return sample(position,frame);
  }});
  const result=(status,reason,tile)=>Object.freeze({status,reason,tile,levels:Object.freeze(levels.map(Object.freeze)),
    totalSampleCalls:calls,targetErrorMeters,referenceOnly:true,runtimeAdmitted:false,gpuCertified:false,interiorErrorCertified:false});
  for(let segments=initialSegments;segments<=maxSegments;segments*=2){
    const before=calls;let tile;
    try{tile=buildPackedReliefTile({surface:boundedSurface,frame:context,latitude:lat,longitude:lon,
      latitudeSegments:segments,longitudeSegments:segments,maxIterations,tolerance,maxLocalMeters,interiorStencil:'centroid-edges'});}
    catch(error){
      if(!(error instanceof SampleBudgetStop))throw error;
      levels.push({segments,status:'sample-budget-exhausted',sampleCalls:calls-before});
      return result('budget-exhausted','sample-calls',null);
    }
    const maxResidualMeters=Math.max(tile.metadata.maxVertexFieldResidualMeters,tile.metadata.maxSampledInteriorResidualMeters);
    levels.push({segments,status:'measured',triangleCount:tile.metadata.triangleCount,maxResidualMeters,sampleCalls:calls-before});
    if(maxResidualMeters<=targetErrorMeters)return result('sampled-target-met',null,tile);
  }
  return result('budget-exhausted','segments',null);
}
