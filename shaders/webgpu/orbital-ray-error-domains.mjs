// Scalar error-state policy only. Callers still prove the original first root,
// current stored-point contact, geometry domain and independent amplification.
export const orbitalRayErrorDomainsWGSL=`
struct OrbitalRayErrorDomains {
  referenceError:f32,
  referenceState:u32,
  queryError:f32,
  status:u32,
}
fn orbitalNonnegativeNormalError(value:f32)->bool {
  let bits=bitcast<u32>(value);let exponent=bits&0x7f800000u;
  return (bits&0x7fffffffu)==0u||((bits&0x80000000u)==0u&&exponent>0u&&exponent<0x7f800000u);
}
// referenceState0: current fixed-direction bound;1: OPEN, retaining its last
// known value. An open state must not be presented as a finite current bound.
fn orbitalRayErrorDomains(referenceError:f32,referenceState:u32,queryError:f32,
    eventError:f32,referenceAmplification:f32,referenceAdmitted:bool)->OrbitalRayErrorDomains {
  var result:OrbitalRayErrorDomains;
  result.referenceError=referenceError;result.referenceState=referenceState;
  result.queryError=queryError;
  if(!(referenceError>=0.0&&referenceError<=1e12&&referenceState<=1u
      &&queryError>=0.0&&queryError<=.005&&eventError>=0.0&&eventError<=1e12
      &&orbitalNonnegativeNormalError(referenceError)&&orbitalNonnegativeNormalError(queryError)
      &&orbitalNonnegativeNormalError(eventError))){return result;}
  result.status=1u;result.referenceState=1u;
  if(referenceState==0u&&referenceError<=.005&&eventError<=.005&&referenceAdmitted
      &&referenceAmplification>=1.0&&referenceAmplification<=10.0){
    let sum=eventError+referenceAmplification*referenceError;
    // Nonnegative normal operands: two successor ULPs cover separate multiply
    // and add rounding, including implementations which contract them to fma.
    result.referenceError=select(0.0,bitcast<f32>(bitcast<u32>(sum)+2u),sum>0.0);
    result.referenceState=0u;
  }
  return result;
}
fn orbitalRayQueryAdmissible(errors:OrbitalRayErrorDomains)->bool {
  return errors.status==1u&&errors.queryError>=0.0&&errors.queryError<=.005;
}
`;

export function referenceRayErrorDomains(referenceError,referenceState,queryError,eventError,amplification,admitted){
  [referenceError,queryError,eventError,amplification]=[referenceError,queryError,eventError,amplification].map(Math.fround);
  const result={referenceError,referenceState,queryError,status:0,queryAdmissible:false};
  const normal=value=>value===0||(value>=2**-126&&Number.isFinite(value));
  if(!(typeof admitted==='boolean'&&Number.isFinite(referenceError)&&referenceError>=0&&referenceError<=Math.fround(1e12)
      &&Number.isInteger(referenceState)&&referenceState>=0&&referenceState<=1
      &&Number.isFinite(queryError)&&queryError>=0&&queryError<=Math.fround(.005)
      &&Number.isFinite(eventError)&&eventError>=0&&eventError<=Math.fround(1e12)
      &&normal(referenceError)&&normal(queryError)&&normal(eventError)))return result;
  result.status=1;result.referenceState=1;result.queryAdmissible=true;
  if(referenceState===0&&referenceError<=Math.fround(.005)&&eventError<=Math.fround(.005)&&admitted
      &&Number.isFinite(amplification)&&amplification>=1&&amplification<=10){
    const sum=Math.fround(eventError+Math.fround(amplification*referenceError));
    const value=new Float32Array([sum]),bits=new Uint32Array(value.buffer);
    if(sum>0)bits[0]+=2;
    result.referenceError=sum>0?value[0]:0;result.referenceState=0;
  }
  return result;
}
