import * as f from './f64-reference-interval.mjs';
import {interval as parameterInterval} from './f32-coordinate-interval.mjs';
import {boundPointRayCoordinates} from './point-ray-coordinate-envelope.mjs';

const point=x=>f.interval(x,x),zero=point(0),two=point(2);
const constant=x=>({value:point(x),speed:zero});
const add=(a,b)=>({value:f.add(a.value,b.value),speed:f.add(a.speed,b.speed)});
const sub=(a,b)=>({value:f.sub(a.value,b.value),speed:f.sub(a.speed,b.speed)});
const mul=(a,b)=>({value:f.mul(a.value,b.value),speed:f.add(f.mul(a.speed,b.value),f.mul(a.value,b.speed))});
function square(a){
  const v=f.mul(a.value,a.value);
  return {value:f.interval(Math.max(0,v.min),v.max),speed:f.mul(two,f.mul(a.value,a.speed))};
}
const divide=(a,b)=>({value:f.div(a.value,b.value),
  speed:f.div(f.sub(f.mul(a.speed,b.value),f.mul(a.value,b.speed)),square(b).value)});
function root(a){const value=f.sqrt(a.value);return {value,speed:f.div(a.speed,f.mul(two,value))};}
const dot=(a,b)=>a.reduce((sum,x,i)=>add(sum,mul(x,b[i])),constant(0));
function angleSpeed(y,x){
  if(!(x.value.min>0))throw RangeError('Reference angle positive-X domain');
  return f.div(f.sub(f.mul(x.value,y.speed),f.mul(y.value,x.speed)),f.add(square(x).value,square(y).value));
}

/** Exact-real canonical pointHeightCoordinate derivative, not rounded WGSL.
 * atan2 values are never approximated: only its smooth positive-X derivative.
 * Existing GPU coordinate UNKNOWN remains UNKNOWN; no footprint is certified.
 */
export function boundPointReferenceCoordinateMotion(args={}){
  const fallback=reason=>Object.freeze({kind:'fallback',reason,gpuCertified:false,runtimeAdmitted:false});
  try{
    const {frame,origin,direction,t0,t1,stablePointAngles=false}=args;
    if(stablePointAngles===true)return fallback('canonical-angle-reference-only');
    if(!(frame instanceof Float32Array)||frame.length!==32||!Array.isArray(origin)||origin.length!==3
      ||!Array.isArray(direction)||direction.length!==3
      ||typeof SharedArrayBuffer!=='undefined'&&frame.buffer instanceof SharedArrayBuffer)
      return fallback('owned-packed-frame-and-ray-required');
    const packed={frame:new Float32Array(frame),origin:Array.from(origin),direction:Array.from(direction),t0,t1,stablePointAngles};
    const gpu=boundPointRayCoordinates(packed),v=packed.frame;
    const parameterDomain=parameterInterval(t0,t1),t={value:parameterDomain,speed:point(1)};
    const q=packed.origin.map((x,i)=>sub(add(constant(x),mul(constant(packed.direction[i]),t)),constant(v[i])));
    const axis=at=>[0,1,2].map(i=>constant(v[at+i]));
    const x=dot(q,axis(4)),y=dot(q,axis(8)),z=add(constant(v[3]),dot(q,axis(12)));
    const s=constant(v[20]),c=constant(v[21]),h=sub(mul(c,z),mul(s,y));
    if(!(h.value.min>0))return fallback('reference-horizontal-domain');
    const xx=square(x),correction=divide(xx,add(root(add(square(h),xx)),h));
    const latitudeY=sub(y,mul(s,correction)),latitudeX=add(z,mul(c,correction));
    return Object.freeze({kind:'point-reference-coordinate-motion',
      xSpeed:f.mul(angleSpeed(x,h),point(v[18])),ySpeed:f.mul(angleSpeed(latitudeY,latitudeX),point(v[19])),
      parameterDomain,gpuCoordinateStatus:gpu.status,gpuCoordinates:gpu,
      frameGrid:Object.freeze({width:v[7],height:v[11],blendCells:v[15]}),
      ...(gpu.status==='unknown'?{gpuCoordinateReason:gpu.reason}:{}),
      referenceArithmetic:'outward-f64-reference-v1',gpuCertified:false,runtimeAdmitted:false,
      scope:'Canonical smooth reference texels per parameter; not GPU coordinate error, footprint, blend, world slope or root certificate'});
  }catch(error){if(!(error instanceof RangeError))throw error;return fallback(error.message);}
}
