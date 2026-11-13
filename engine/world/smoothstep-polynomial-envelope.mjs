import {interval,mul,sub} from './f32-coordinate-interval.mjs';

/** Clamped-input t*t*(3-2*t), not output clipping. Monotone exact polynomial
 * plus absolute round/FTZ reserve for <=16 adjacent-F32 events and accurate
 * fusion of this graph. Supplied t must already enclose input clamping.
 * Intersect two enclosures; no universal compiler/GPU certificate. */
export function boundSmoothstepPolynomial(t){
  if(!t||!Number.isFinite(t.min)||!Number.isFinite(t.max)||t.min<0||t.max>1||t.min>t.max)
    throw RangeError('Clamped smoothstep input interval required');
  const raw=mul(mul(t,t),sub(interval(3,3),mul(interval(2,2),t)));
  const u=2**-23,n=16,scale=5;
  const error=n*u/(1-n*u)*scale+n*2**-126*scale/(1-n*u)+64*Number.EPSILON;
  const polynomial=x=>x*x*(3-2*x);
  const monotone=interval(polynomial(t.min)-error,polynomial(t.max)+error);
  return interval(Math.max(raw.min,monotone.min),Math.min(raw.max,monotone.max));
}
