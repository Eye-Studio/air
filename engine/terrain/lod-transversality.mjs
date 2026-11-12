const storage=new ArrayBuffer(8),float=new Float64Array(storage),bits=new BigUint64Array(storage);
function next(value,up){
  if(!Number.isFinite(value))return value;
  if(value===0)return up?Number.MIN_VALUE:-Number.MIN_VALUE;
  float[0]=value;bits[0]+=(value>0)===up?1n:-1n;return float[0];
}
const finiteNonnegative=value=>Number.isFinite(value)&&value>=0;

/** Geometry-only conditional estimate. Caller bounds must cover the WHOLE root
 * bracket in one canonical source generation, not just the selected hit point.
 * radialAbsSpeedMin bounds its absolute magnitude with a fixed radialSign
 * throughout that bracket; it is NOT a signed derivative at one point.
 * heightErrorM must include the selected hit's residual and all source errors.
 * Speeds are metres per ray-parameter unit; slope is metres/metre. The bracket
 * must contain both roots and their connecting segment. Fallback is uncertainty,
 * not proof that an approximation is unsafe.
 * This does not certify root existence, earliest hit, normal quality or GPU use.
 */
export function boundLodRootDisplacement({heightErrorM,radialAbsSpeedMin,radialSign,
  tangentSpeedMax,terrainSlopeMax,parameterBudget}={}){
  const fallback=reason=>Object.freeze({kind:'fallback',reason,runtimeAdmitted:false});
  if(![heightErrorM,radialAbsSpeedMin,tangentSpeedMax,terrainSlopeMax,parameterBudget].every(finiteNonnegative)
    ||radialSign!==1&&radialSign!==-1)return fallback('invalid-bound');
  // Strict outward rounding at each operation, including zero/subnormal cases.
  const tangentContribution=next(terrainSlopeMax*tangentSpeedMax,true);
  const derivativeMin=next(radialAbsSpeedMin-tangentContribution,false);
  if(!Number.isFinite(derivativeMin)||!(derivativeMin>0))return fallback('grazing-or-unbounded');
  const parameterError=heightErrorM===0?0:next(heightErrorM/derivativeMin,true);
  if(!Number.isFinite(parameterError))return fallback('parameter-overflow');
  if(parameterError>parameterBudget)return fallback('parameter-budget');
  return Object.freeze({kind:'transverse-bound',derivativeMin,parameterError,
    runtimeAdmitted:false,requirements:'Whole-bracket source bounds, root existence/earliest-hit, normal and image gates still required'});
}
