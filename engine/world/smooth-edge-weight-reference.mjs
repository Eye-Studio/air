import * as f from './f64-reference-interval.mjs';
const point=x=>f.interval(x,x),zero=point(0),one=point(1);
const result=(value,speed)=>Object.freeze({value,speed,gpuCertified:false,runtimeAdmitted:false});
const smooth=t=>t===0?zero:t===1?one:f.mul(f.mul(point(t),point(t)),f.sub(point(3),f.mul(point(2),point(t))));
const slope=t=>t===0||t===1?zero:f.mul(point(6),f.mul(point(t),f.sub(one,point(t))));

/** Exact-real monotonic smoothstep(0,scale,p), never a GPU value clamp. */
export function boundSmoothstepReference({coordinate,speed,scale}={}){
  const p=f.interval(coordinate?.min,coordinate?.max),v=f.interval(speed?.min,speed?.max);
  if(!Number.isFinite(scale)||scale<=0)throw RangeError('Positive finite reference smoothstep scale required');
  if(p.max<=0)return result(zero,zero);
  if(p.min>=scale)return result(one,zero);
  const raw=f.div(p,point(scale));
  const t=f.interval(Math.max(0,Math.min(1,raw.min)),Math.max(0,Math.min(1,raw.max)));
  const first=smooth(t.min),lastValue=smooth(t.max);
  const value=f.interval(Math.max(0,first.min),Math.min(1,lastValue.max));
  const a=slope(t.min),b=slope(t.max);
  const peak=t.min<=.5&&t.max>=.5?1.5:Math.max(a.max,b.max);
  const factor=f.div(f.interval(Math.max(0,Math.min(a.min,b.min)),Math.min(1.5,peak)),point(scale));
  return result(value,f.mul(factor,v));
}

/** Exact-real smoothstep(0,blend,min(p,last-p)); integer grid extent.
 * Reference values may intersect known [0,1] range, never rounded GPU values.
 */
export function boundSmoothEdgeWeightReference({coordinate,speed,last,blend}={}){
  const p=f.interval(coordinate?.min,coordinate?.max),v=f.interval(speed?.min,speed?.max);
  if(!Number.isSafeInteger(last)||last<=0||!Number.isFinite(blend)||blend<=0||blend>last/2)
    throw RangeError('Positive producer-domain edge blend and integer extent required');
  if(p.max<=0||p.min>=last)return result(zero,zero);
  const opposite=f.sub(point(last),p),flatRight=f.sub(point(last),point(blend));
  if(p.min>=blend&&p.max<=flatRight.min)return result(one,zero);
  const edge=f.interval(Math.min(p.min,opposite.min),Math.min(p.max,opposite.max));
  let edgeSpeed;
  if(p.max<=last/2)edgeSpeed=v;
  else if(p.min>=last/2)edgeSpeed=f.interval(-v.max,-v.min);
  else{const magnitude=Math.max(Math.abs(v.min),Math.abs(v.max));edgeSpeed=f.interval(-magnitude,magnitude);}
  return boundSmoothstepReference({coordinate:edge,speed:edgeSpeed,scale:blend});
}
