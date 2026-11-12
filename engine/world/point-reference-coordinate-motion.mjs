import * as f from './f64-reference-interval.mjs';
import {interval as parameterInterval} from './f32-coordinate-interval.mjs';
import {boundPointRayCoordinates} from './point-ray-coordinate-envelope.mjs';
import {constant,add,sub,mul,square,divide,root,dot,angleSpeed} from './reference-interval-jet.mjs';

const point=x=>f.interval(x,x);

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
