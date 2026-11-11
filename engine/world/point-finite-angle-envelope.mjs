import * as f from './f32-coordinate-interval.mjs';

const LIMIT=2**-12;
/** CPU model ONLY for pointHeightAngleFinite's explicit guarded quotient graph.
 * It must not certify the unchanged atan2 at zero/subnormal y. For supported
 * positive normal x, multiplication by LIMIT is exact F32 exponent scaling.
 */
export function boundFinitePointAngle(y,x){
  y=f.interval(y.min,y.max);x=f.interval(x.min,x.max);
  if(x.min<1){
    if(x.max>=1)throw RangeError('Finite angle x predicate straddles one');
    return f.atan2PositiveX(y,x);
  }
  const maxY=Math.max(Math.abs(y.min),Math.abs(y.max));
  if(maxY<=x.min*LIMIT)return f.div(y,x);
  const minY=y.min>0?y.min:y.max<0?-y.max:0;
  if(minY>x.max*LIMIT)return f.atan2PositiveX(y,x);
  const parts=[],linearMin=Math.max(y.min,-x.max*LIMIT),linearMax=Math.min(y.max,x.max*LIMIT);
  if(linearMin<=linearMax)parts.push(f.div(f.interval(linearMin,linearMax),x));
  const positiveMin=Math.max(y.min,x.min*LIMIT),negativeMax=Math.min(y.max,-x.min*LIMIT);
  if(positiveMin<=y.max)parts.push(f.atan2PositiveX(f.interval(positiveMin,y.max),x));
  if(y.min<=negativeMax)parts.push(f.atan2PositiveX(f.interval(y.min,negativeMax),x));
  if(!parts.length)throw RangeError('Finite angle has no admitted branch');
  return f.interval(Math.min(...parts.map(p=>p.min)),Math.max(...parts.map(p=>p.max)));
}
