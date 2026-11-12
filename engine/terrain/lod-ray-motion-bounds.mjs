import {interval,add,sub,mul,div,sqrt,dot3} from '../world/f32-coordinate-interval.mjs';

/** Euclidean radial geometry only. Not a certificate for the renderer's rounded
 * rational altitude graph, composed terrain slope, normals or earliest root.
 * Each interval realization is one fixed affine ray over the entire bracket;
 * direction uncertainty must not represent a direction changing with time.
 */
export function boundLodRayMotion({origin,direction,parameter}={}){
  const fallback=reason=>Object.freeze({kind:'fallback',reason,runtimeAdmitted:false});
  try{
    if(!Array.isArray(origin)||!Array.isArray(direction)||origin.length!==3||direction.length!==3)
      return fallback('invalid-ray');
    const checked=value=>interval(value?.min,value?.max);
    const ro=origin.map(checked),rd=direction.map(checked),t=checked(parameter);
    if(t.min<0)return fallback('invalid-parameter');
    const position=ro.map((p,i)=>add(p,mul(rd[i],t)));
    const radius=sqrt(dot3(position,position));
    const speedSquared=dot3(rd,rd);
    if(!(speedSquared.min>0))return fallback('zero-or-uncertain-direction');
    const radial=div(dot3(position,rd),radius);
    let radialSign,radialAbsSpeedMin;
    if(radial.min>0){radialSign=1;radialAbsSpeedMin=radial.min;}
    else if(radial.max<0){radialSign=-1;radialAbsSpeedMin=-radial.max;}
    else return fallback('radial-sign-crossing');
    const absolute=interval(radialAbsSpeedMin,radialAbsSpeedMin);
    const squareLower=Math.max(0,mul(absolute,absolute).min);
    const tangentSquared=sub(speedSquared,interval(squareLower,squareLower));
    if(tangentSquared.max<0)return fallback('inconsistent-motion-bound');
    const tangentSpeedMax=tangentSquared.max===0?0:sqrt(interval(tangentSquared.max,tangentSquared.max)).max;
    return Object.freeze({kind:'radial-motion-bound',radialSign,radialAbsSpeedMin,tangentSpeedMax,
      parameter:Object.freeze({...t}),radius,radial,runtimeAdmitted:false,
      scope:'Whole-bracket Euclidean geometry in supplied body-relative intervals; canonical field/source/error ownership not certified'});
  }catch(error){
    if(!(error instanceof RangeError))throw error;
    return fallback('unsupported-interval-domain');
  }
}
