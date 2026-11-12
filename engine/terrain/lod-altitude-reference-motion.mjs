import {interval,add,sub,mul,div,sqrt,dot3} from '../world/f64-reference-interval.mjs';

/** Smooth real reference of globalReliefRadialAltitude, NOT a derivative of its
 * discontinuous rounded GPU evaluation. Supply fixed camera/up realizations.
 */
export function boundLodAltitudeReferenceMotion({origin,direction,camera,up,radius,cameraHeight,parameter,requireSigned=true}={}){
  if(typeof requireSigned!=='boolean')throw TypeError('Signed altitude policy must be boolean');
  const fallback=reason=>Object.freeze({kind:'fallback',reason,runtimeAdmitted:false});
  try{
    const checked=x=>interval(x?.min,x?.max);
    if(![origin,direction,camera,up].every(v=>Array.isArray(v)&&v.length===3))return fallback('invalid-reference');
    const ro=origin.map(checked),rd=direction.map(checked),cam=camera.map(checked),u=up.map(checked);
    const r=checked(radius),h=checked(cameraHeight),t=checked(parameter);
    if(!(r.min>0)||t.min<0)return fallback('invalid-domain');
    const rel=ro.map((x,i)=>sub(x,cam[i]));
    const vertical=dot3(rel,u),verticalSpeed=dot3(rd,u);
    const intercept=[add(add(r,h),vertical),...rel.map((x,i)=>sub(x,mul(u[i],vertical)))];
    const velocity=[verticalSpeed,...rd.map((x,i)=>sub(x,mul(u[i],verticalSpeed)))];
    const position=intercept.map((x,i)=>add(x,mul(velocity[i],t)));
    const dot4=(a,b)=>a.reduce((sum,x,i)=>add(sum,mul(x,b[i])),interval(0,0));
    const norm=sqrt(dot4(position,position));
    const derivative=div(dot4(position,velocity),norm);
    let altitudeDerivativeSign,altitudeAbsDerivativeMin;
    if(derivative.min>0){altitudeDerivativeSign=1;altitudeAbsDerivativeMin=derivative.min;}
    else if(derivative.max<0){altitudeDerivativeSign=-1;altitudeAbsDerivativeMin=-derivative.max;}
    else if(requireSigned)return fallback('reference-sign-crossing');
    else{altitudeDerivativeSign=0;altitudeAbsDerivativeMin=0;}
    return Object.freeze({kind:'altitude-reference-motion',referenceAltitude:sub(norm,r),altitudeDerivative:derivative,altitudeDerivativeSign,altitudeAbsDerivativeMin,
      referenceArithmetic:'outward-f64-reference-v1',
      runtimeAdmitted:false,scope:'Smooth rational-altitude reference only; GPU value-error, terrain and source ownership remain required'});
  }catch(error){
    if(!(error instanceof RangeError))throw error;
    return fallback('unsupported-interval-domain');
  }
}
