import * as f from './f64-reference-interval.mjs';
import {interval as parameterInterval} from './f32-coordinate-interval.mjs';
import {boundParentRayCoordinates} from './parent-ray-coordinate-envelope.mjs';
import {constant,add,sub,mul,square,normalize,angleSpeed} from './reference-interval-jet.mjs';
const point=x=>f.interval(x,x),DEGREES=Math.fround(57.295779513082322865);

/** Parent ERP smooth-reference angular/raw-row rates, not clamped/polar height.
 * GPU coordinate UNKNOWN remains separate. No asin/atan2 values approximated.
 */
export function boundParentReferenceCoordinateMotion(args={}){
  const fallback=reason=>Object.freeze({kind:'fallback',reason,gpuCertified:false,runtimeAdmitted:false});
  try{
    const {cameraPosition,bodyCenter,origin,direction,bodyRadius,cameraHeight,t0,t1,width,height}=args;
    const vectors={cameraPosition,bodyCenter,origin,direction};
    if(!Object.values(vectors).every(v=>Array.isArray(v)&&v.length===3))return fallback('packed-parent-vectors-required');
    const packed={bodyRadius,cameraHeight,t0,t1,width,height};
    for(const [name,v]of Object.entries(vectors))packed[name]=Array.from(v);
    const gpu=boundParentRayCoordinates(packed);
    const parameterDomain=parameterInterval(t0,t1),t={value:parameterDomain,speed:point(1)};
    const camera=packed.cameraPosition.map(constant),center=packed.bodyCenter.map(constant);
    const up=normalize(camera.map((x,i)=>sub(x,center[i])));
    const radiusHeight=add(constant(bodyRadius),constant(cameraHeight));
    const virtual=packed.origin.map((x,i)=>add(mul(up[i],radiusHeight),
      sub(add(constant(x),mul(constant(packed.direction[i]),t)),camera[i])));
    const n=normalize(virtual);
    if(!(n[2].value.min>0)||n[1].value.min<=-.99||n[1].value.max>=.99)
      return fallback('reference-positive-Z-nonpolar-domain');
    const longitudeSpeed=f.mul(angleSpeed(n[0],n[2]),point(DEGREES));
    const asinDenominator=f.sqrt(f.sub(point(1),square(n[1]).value));
    const latitudeSpeed=f.mul(f.div(n[1].speed,asinDenominator),point(DEGREES));
    return Object.freeze({kind:'parent-reference-coordinate-motion',longitudeSpeed,latitudeSpeed,
      xSpeed:f.div(f.mul(longitudeSpeed,point(width)),point(360)),
      rawYSpeed:f.div(f.mul(latitudeSpeed,point(-height)),point(180)),
      parameterDomain,gpuCoordinateStatus:gpu.status,gpuCoordinates:gpu,
      ...(gpu.status==='unknown'?{gpuCoordinateReason:gpu.reason}:{}),
      degreesFactor:DEGREES,referenceArithmetic:'outward-f64-reference-v1',gpuCertified:false,runtimeAdmitted:false,
      scope:'Smooth parent angular/ERP raw-row rates; not clamped row, polar interpolation, GPU or source-generation certificate'});
  }catch(error){if(!(error instanceof RangeError))throw error;return fallback(error.message);}
}
