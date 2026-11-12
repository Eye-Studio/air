import {sub,interval} from './f64-reference-interval.mjs';
const flags={gpuCertified:false,runtimeAdmitted:false,firstRootCertified:false};

/** Same-parameter smooth field rate: altitude minus composed terrain height.
 * A signed rate alone proves neither a root nor GPU source equivalence.
 */
export function boundReliefFieldReferenceMotion({altitudeMotion,heightMotion}={}){
  const unknown=reason=>Object.freeze({status:'unknown',reason,...flags});
  if(altitudeMotion?.kind!=='altitude-reference-motion'||heightMotion?.status!=='bounded')
    return unknown('Bounded altitude and height reference motion required');
  const a=altitudeMotion.parameterDomain,h=heightMotion.parameterDomain;
  if(!a||!h||a.min!==h.min||a.max!==h.max)return unknown('Field parameter domains differ');
  try{
    const speed=sub(altitudeMotion.altitudeDerivative,heightMotion.referenceHeightSpeed);
    const sign=speed.min>0?1:speed.max<0?-1:0;
    return Object.freeze({status:'bounded',referenceFieldSpeed:speed,
      ...(altitudeMotion.referenceAltitude?{referenceFieldValue:sub(altitudeMotion.referenceAltitude,heightMotion.referenceHeight)}:{}),
      derivativeSign:sign,absDerivativeLower:sign===1?speed.min:sign===-1?-speed.max:0,
      parameterDomain:interval(a.min,a.max),...flags,
      scope:'Smooth field derivative only; not root existence, GPU value-error or normal certificate'});
  }catch(error){if(!(error instanceof RangeError))throw error;return unknown(error.message);}
}
