import * as f from './f64-reference-interval.mjs';
import {boundPointReferenceCoordinateMotion} from './point-reference-coordinate-motion.mjs';
import {boundPointActorMask} from './point-actor-mask-envelope.mjs';
import {boundSmoothstepReference} from './smooth-edge-weight-reference.mjs';
const point=x=>f.interval(x,x),zero=point(0),one=point(1);
const flags={gpuCertified:false,runtimeAdmitted:false};
const unknown=reason=>Object.freeze({status:'unknown',reason,...flags});
function outside(p,last,moat){
  const beyond=f.sub(p,point(last));
  return f.interval(Math.min(moat,Math.max(-p.max,beyond.min,0)),
    Math.min(moat,Math.max(-p.min,beyond.max,0)));
}
const square=p=>{const r=f.mul(p,p);return f.interval(Math.max(0,r.min),r.max);};

/** v4 actor-moat reference rates. Caller must bind the same frame/moat/source.
 * Nonexpansive capped-distance map avoids division by its zero-distance cusp.
 */
export function boundPointActorMaskReferenceMotion({version,moatCells,referenceOnly=false,...ray}={}){
  if(typeof referenceOnly!=='boolean')throw TypeError('Reference mask policy must be boolean');
  try{
    if(version!==4)return unknown('v4-reference-graph-required');
    const motion=boundPointReferenceCoordinateMotion(ray);
    if(motion.kind==='fallback')return unknown(motion.reason);
    if(!referenceOnly&&motion.gpuCoordinateStatus!=='bounded')return unknown('GPU coordinate domain: '+motion.gpuCoordinateReason);
    const coordinates=referenceOnly?motion.referenceCoordinates:motion.gpuCoordinates,{width,height}=motion.frameGrid;
    const gpuMask=boundPointActorMask({coordinates:motion.gpuCoordinates,width,height,moatCells});
    if(!referenceOnly&&gpuMask.status!=='bounded')return unknown(gpuMask.reason);
    if(coordinates?.status!=='bounded')return unknown(coordinates?.reason??'Reference mask coordinates unavailable');
    const finish=(value,speed)=>Object.freeze({status:'bounded',referenceMask:value,referenceMaskSpeed:speed,
      gpuMask,referenceOnly,parameterDomain:motion.parameterDomain,...flags,
      scope:'v4 reference mask rate only; not GPU mask admission, composed field or source-generation certificate'});
    const x=coordinates.x,y=coordinates.y;
    if(x.min>=0&&x.max<=width-1&&y.min>=0&&y.max<=height-1)return finish(zero,zero);
    const ox=outside(x,width-1,moatCells),oy=outside(y,height-1,moatCells);
    if(ox.min>=moatCells||oy.min>=moatCells)return finish(one,zero);
    const sum=f.add(square(ox),square(oy)),distance=f.sqrt(f.interval(Math.max(0,sum.min),sum.max));
    const speedMagnitude=p=>point(Math.max(Math.abs(p.min),Math.abs(p.max)));
    const speedSquared=f.add(square(speedMagnitude(motion.xSpeed)),square(speedMagnitude(motion.ySpeed)));
    const speedNorm=f.sqrt(f.interval(Math.max(0,speedSquared.min),speedSquared.max)).max;
    const mask=boundSmoothstepReference({coordinate:distance,speed:f.interval(-speedNorm,speedNorm),scale:moatCells});
    return finish(mask.value,mask.speed);
  }catch(error){if(!(error instanceof RangeError))throw error;return unknown(error.message);}
}
