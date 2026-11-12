import {interval,sub,div,sqrt,dot3} from '../world/f64-reference-interval.mjs';
import {interval as uploadedParameterInterval} from '../world/f32-coordinate-interval.mjs';
import {boundRadialAltitude} from '../world/radial-altitude-envelope.mjs';
import {boundLodAltitudeReferenceMotion} from './lod-altitude-reference-motion.mjs';
import {boundRadialAltitudeReferenceError} from '../world/radial-altitude-reference-error.mjs';

/** Shares actual uploaded-F32 input admission with the canonical value envelope.
 * These two bounds have different meanings; do not treat either as normal or
 * composed terrain/root admission, nor subtract their centres as an error bound.
 */
export function boundPackedLodAltitudeMotion(input,{requireSigned=true}={}){
  if(typeof requireSigned!=='boolean')throw TypeError('Signed altitude policy must be boolean');
  const fallback=reason=>Object.freeze({kind:'fallback',reason,runtimeAdmitted:false});
  try{
    const keys=['cameraPosition','bodyCenter','origin','direction'];
    const packed={...input};
    for(const key of keys){
      if(!Array.isArray(input?.[key]))return fallback('invalid-packed-ray');
      packed[key]=input[key].slice();
    }
    const rounded=boundRadialAltitude(packed);
    if(rounded.status!=='bounded')return fallback('unsupported-rounded-altitude');
    const point=x=>interval(x,x);
    const radial=packed.cameraPosition.map((v,i)=>sub(point(v),point(packed.bodyCenter[i])));
    const length=sqrt(dot3(radial,radial));
    const up=radial.map(v=>div(v,length));
    const parameterDomain=uploadedParameterInterval(packed.t0,packed.t1);
    const motion=boundLodAltitudeReferenceMotion({origin:packed.origin.map(point),direction:packed.direction.map(point),
      camera:packed.cameraPosition.map(point),up,radius:point(packed.bodyRadius),
      cameraHeight:point(packed.cameraHeight),parameter:parameterDomain,requireSigned});
    if(motion.kind==='fallback')return motion;
    const valueError=boundRadialAltitudeReferenceError(packed);
    if(valueError.status!=='bounded')return fallback('unsupported-reference-value-error');
    return Object.freeze({...motion,parameterDomain,roundedAltitudeEnvelope:rounded.altitude,
      referenceValueErrorUpperM:valueError.errorUpperM,
      arithmeticModel:valueError.arithmeticModel,parameterContract:valueError.parameterContract,
      gpuCertified:false,
      scope:'Same uploaded-F32 camera/body/ray admission; smooth reference derivative, rounded value envelope and reference value error remain separate. No source generation or terrain/root certificate.'});
  }catch(error){
    if(!(error instanceof RangeError))throw error;
    return fallback('invalid-or-unsupported-packed-domain');
  }
}
