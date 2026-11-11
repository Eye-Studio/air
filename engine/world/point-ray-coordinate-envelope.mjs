import * as f from './f32-coordinate-interval.mjs';
import {boundFinitePointAngle} from './point-finite-angle-envelope.mjs';

const point=x=>f.interval(x,x);
const finiteF32=x=>Number.isFinite(x)&&Math.fround(x)===x;
/** Candidate enclosure of the captured pointHeightCoordinate expression.
 * Inputs must be actual F32 ray/frame values; this does not infer a parent-ERP
 * region or blend/mask weights. Unsupported arithmetic yields unknown, not miss.
 */
export function boundPointRayCoordinates({frame,origin,direction,t0,t1,stablePointAngles=false}={}){
  if(typeof stablePointAngles!=='boolean')throw TypeError('Stable point angle policy must be boolean');
  if(!(frame instanceof Float32Array)||frame.length!==32||!frame.every(Number.isFinite)
    ||frame[28]!==1||frame[29]!==3855||frame[3]<100000||frame[3]>1e8
    ||![origin,direction].every(v=>Array.isArray(v)&&v.length===3&&v.every(finiteF32))
    ||![t0,t1].every(Number.isFinite)||t0<0||t1<t0||t1>1e7)
    throw RangeError('Finite F32 point frame/ray and ordered finite segment required');
  const unknown=reason=>Object.freeze({status:'unknown',reason,gpuCertified:false});
  try{
    const t=f.interval(t0,t1),position=origin.map((v,i)=>f.add(point(v),f.mul(point(direction[i]),t)));
    const q=position.map((v,i)=>f.sub(v,point(frame[i]))),axis=at=>[0,1,2].map(i=>point(frame[at+i]));
    const x=f.dot3(q,axis(4)),y=f.dot3(q,axis(8)),z=f.add(point(frame[3]),f.dot3(q,axis(12)));
    const s=point(frame[20]),c=point(frame[21]),h=f.sub(f.mul(c,z),f.mul(s,y));
    if(h.min<=0)return unknown('Point frame horizontal denominator may be nonpositive');
    const square=a=>{const b=f.mul(a,a);return Object.freeze({min:Math.max(0,b.min),max:b.max});};
    const xx=square(x),correction=f.div(xx,f.add(f.sqrt(f.add(square(h),xx)),h));
    const angle=stablePointAngles?boundFinitePointAngle:f.atan2PositiveX;
    const longitude=angle(x,h);
    const latitude=angle(f.sub(y,f.mul(s,correction)),f.add(z,f.mul(c,correction)));
    const cx=f.add(point(frame[16]),f.mul(longitude,point(frame[18])));
    const cy=f.add(point(frame[17]),f.mul(latitude,point(frame[19])));
    const texels={x0:Math.floor(cx.min),y0:Math.floor(cy.min),x1:Math.floor(cx.max)+2,y1:Math.floor(cy.max)+2};
    if(!Object.values(texels).every(Number.isSafeInteger))return unknown('Point texel rectangle exceeds safe integer range');
    return Object.freeze({status:'bounded',x:cx,y:cy,texels:Object.freeze(texels),
      arithmeticModel:stablePointAngles?'point-coordinate-f32-finite-angle-v1':'point-coordinate-f32-interval-v1',gpuCertified:false});
  }catch(error){if(error instanceof RangeError)return unknown(error.message);throw error;}
}
