import {interval} from './f32-coordinate-interval.mjs';

const U=2**-23,NORMAL=2**-126,EPS=Number.EPSILON;
const gamma=n=>n*U/(1-n*U),flush=(n,scale)=>n*NORMAL*Math.max(1,scale)/(1-n*U);
const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(x=>Number.isFinite(x)&&Math.fround(x)===x);

/** CPU operation-model candidate for dot((ro+rd*t)-camera,up). Preserve common
 * ray time in the real affine term, then bound F32 construction/FTZ, uncertain
 * up and dot reassociation separately. up must already enclose normalization.
 * Models <=16 component construction and <=32 dot rounding/input events, NOT
 * arbitrary algebra/whole-shader/compiler behavior. No runtime registration.
 */
export function boundAffineRayVertical({origin,direction,cameraPosition,up,t0,t1}={}){
  if(![origin,direction,cameraPosition].every(vector)
    ||![...origin,...cameraPosition].every(x=>Math.abs(x)<=1e8)||!direction.every(x=>Math.abs(x)<=2)
    ||![t0,t1].every(Number.isFinite)||t0<0||t1<t0||t1>1e7
    ||!Array.isArray(up)||up.length!==3||!Array.from(up).every(b=>b&&Number.isFinite(b.min)&&Number.isFinite(b.max)&&b.min<=b.max&&b.min>=-2&&b.max<=2))
    throw RangeError('Affine vertical requires finite supported F32 ray and enclosing normalized-up intervals');
  const time=interval(t0,t1),loT=time.min,hiT=time.max;
  let intercept=0,slope=0,coefficientScale=0,slopeScale=0,uncertainty=0,dotScale=0,displacementScale=0;
  for(let i=0;i<3;i++){
    const a=origin[i]-cameraPosition[i],b=direction[i],mid=up[i].min/2+up[i].max/2;
    const radius=Math.max(Math.abs(up[i].min-mid),Math.abs(up[i].max-mid));
    const scale=Math.abs(origin[i])+Math.abs(cameraPosition[i])+Math.abs(b)*hiT;
    // A flushed direction input is amplified by time, not merely its tiny
    // weighted term. Keep this reserve explicit rather than using host slack.
    const construction=gamma(16)*scale+flush(16,scale)+16*NORMAL*(hiT+2)/(1-16*U);
    const d=Math.max(Math.abs(a+b*loT),Math.abs(a+b*hiT));
    intercept+=a*mid;slope+=b*mid;coefficientScale+=Math.abs(a*mid);slopeScale+=Math.abs(b*mid);
    uncertainty+=construction*Math.abs(mid)+(d+construction)*radius;
    dotScale+=(d+construction)*Math.max(Math.abs(up[i].min),Math.abs(up[i].max));
    displacementScale+=d+construction;
  }
  // Covers host-double endpoint/coefficient arithmetic as well as arithmetic
  // used to compute the reserve itself; not an assumption of exact F64 sums.
  const host=64*EPS*(coefficientScale+hiT*slopeScale+dotScale+uncertainty+1);
  const reserve=uncertainty+gamma(32)*dotScale+flush(32,Math.max(dotScale,displacementScale))+host;
  const a=intercept+slope*loT,b=intercept+slope*hiT;
  const vertical=interval(Math.min(a,b)-reserve,Math.max(a,b)+reserve);
  return Object.freeze({status:'bounded',vertical,reserve,
    arithmeticModel:'affine-ray-vertical-16-32-v1',gpuCertified:false});
}
