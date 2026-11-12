import * as f from './f32-coordinate-interval.mjs';
const LIMIT=2**-12;

/** Operation model for the explicit OFF parent longitude policy, not raw atan2.
 * x>=.5 makes threshold scaling exact over this positive-normal domain.
 * This encloses source outputs; quotient-to-real-angle error is separate.
 */
export function boundFiniteParentLongitude(y,x){
  y=f.interval(y.min,y.max);x=f.interval(x.min,x.max);
  if(x.min<.5){
    if(x.max>=.5)throw RangeError('Parent longitude predicate straddles one half');
    return f.atan2PositiveX(y,x);
  }
  const maxY=Math.max(Math.abs(y.min),Math.abs(y.max));
  if(maxY<=x.min*LIMIT)return f.div(y,x);
  const minY=y.min>0?y.min:y.max<0?-y.max:0;
  if(minY>x.max*LIMIT)return f.atan2PositiveX(y,x);
  const parts=[],lo=Math.max(y.min,-x.max*LIMIT),hi=Math.min(y.max,x.max*LIMIT);
  if(lo<=hi)parts.push(f.div(f.interval(lo,hi),x));
  const positive=Math.max(y.min,x.min*LIMIT),negative=Math.min(y.max,-x.min*LIMIT);
  if(positive<=y.max)parts.push(f.atan2PositiveX(f.interval(positive,y.max),x));
  if(y.min<=negative)parts.push(f.atan2PositiveX(f.interval(y.min,negative),x));
  if(!parts.length)throw RangeError('Parent longitude has no admitted branch');
  return f.interval(Math.min(...parts.map(v=>v.min)),Math.max(...parts.map(v=>v.max)));
}
