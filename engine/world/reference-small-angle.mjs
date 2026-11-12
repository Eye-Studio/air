import * as f from './f64-reference-interval.mjs';
const p=x=>f.interval(x,x);

/** Real atan(q) enclosure for |q|<=1/2. Alternating-series remainder <=|q|^31/31.
 * Every polynomial operation is outward F64. No host transcendental estimate
 * or WGSL atan2 accuracy assumption is used, including at signed zero.
 */
export function boundReferenceSmallAtan(q){
  q=f.interval(q?.min,q?.max);
  const magnitude=Math.max(Math.abs(q.min),Math.abs(q.max));
  if(magnitude>.5)throw RangeError('Reference atan ratio exceeds one half');
  const squared=f.mul(q,q);
  let power=q,sum=p(0);
  for(let k=0;k<15;k++){
    sum=f.add(sum,f.div(power,p(2*k+1)));
    power=f.mul(f.mul(power,squared),p(-1));
  }
  let remainder=p(1);
  for(let k=0;k<31;k++)remainder=f.mul(remainder,p(magnitude));
  const error=f.div(remainder,p(31)).max;
  return f.add(sum,f.interval(-error,error));
}

/** Positive denominator excludes atan2 branch cut; reference only. */
export function boundReferenceSmallAngle(y,x){
  y=f.interval(y?.min,y?.max);x=f.interval(x?.min,x?.max);
  if(!(x.min>0))throw RangeError('Reference angle requires positive denominator');
  return boundReferenceSmallAtan(f.div(y,x));
}
