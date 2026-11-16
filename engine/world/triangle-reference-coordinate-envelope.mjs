import * as f from './f64-reference-interval.mjs';
import {boundReferenceSmallAngle} from './reference-small-angle.mjs';

const p=x=>f.interval(x,x);
const flags=Object.freeze({referenceOnly:true,gpuCertified:false,runtimeAdmitted:false,
  mathAtan2AgreementProven:false,wgslAgreementProven:false,
  interpolationErrorCertified:false,clearanceCertified:false});
const unknown=reason=>Object.freeze({status:'unknown',reason,...flags});
const square=a=>{
  const v=f.mul(a,a);
  return f.interval(a.min<=0&&a.max>=0?0:Math.max(0,v.min),v.max);
};
const selfDot=a=>a.reduce((sum,x)=>f.add(sum,square(x)),p(0));
const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const shared=v=>typeof SharedArrayBuffer!=='undefined'&&v?.buffer instanceof SharedArrayBuffer;

/** Exact-real graph enclosure using outward F64 arithmetic on a triangle AABB.
 * Point coordinates follow pointFieldFrameCoordinate; altitude follows the
 * rationalized packed-relief reference graph. This is NOT an enclosure of JS
 * Math.atan2/Math.hypot evaluation error, WGSL rounding, interpolation remainder,
 * source heights, first roots, or physics. No source packet is sampled.
 */
export function boundTriangleReferenceCoordinates({frame,vertices,cameraPosition,bodyCenter,
  bodyRadius,cameraHeight}={}, {singleCell=true}={}){
  if(typeof singleCell!=='boolean')return unknown('Single-cell policy must be boolean');
  if(!(frame instanceof Float32Array)||frame.length!==32||shared(frame))return unknown('Owned packed point frame required');
  const v=new Float32Array(frame);
  const points=Array.isArray(vertices)&&vertices.length===3
    ?vertices.map(x=>Array.isArray(x)&&x.length===3?Array.from(x):null):null;
  const camera=Array.isArray(cameraPosition)?Array.from(cameraPosition):null;
  const center=Array.isArray(bodyCenter)?Array.from(bodyCenter):null;
  if(!points||points.length!==3||!points.every(vector)||!vector(camera)||!vector(center)
    ||!v.every(Number.isFinite)||v[28]!==1||v[29]!==3855
    ||![v[7],v[11]].every(n=>Number.isInteger(n)&&n>=3&&n<=1025)
    ||!(v[15]>=1&&v[15]<=Math.min(v[7]-1,v[11]-1)/2)
    ||!(v[18]>0&&v[19]<0&&v[21]>0)
    ||!Number.isFinite(bodyRadius)||bodyRadius<1e5||bodyRadius>1e8||v[3]!==bodyRadius
    ||!Number.isFinite(cameraHeight)||cameraHeight< -12000||cameraHeight>1e7)
    return unknown('Finite supported triangle, point frame and radial metadata required');
  try{
    const aabb=[0,1,2].map(k=>f.interval(Math.min(...points.map(x=>x[k])),Math.max(...points.map(x=>x[k]))));
    const q=aabb.map((x,k)=>f.sub(x,p(v[k])));
    const dot=offset=>f.dot3(q,[0,1,2].map(k=>p(v[offset+k])));
    const x=dot(4),y=dot(8),z=f.add(p(v[3]),dot(12));
    const h=f.sub(f.mul(p(v[21]),z),f.mul(p(v[20]),y));
    if(!(h.min>0))return unknown('Point projection not positive over triangle AABB');
    const correction=f.div(square(x),f.add(f.sqrt(f.add(square(h),square(x))),h));
    const latitudeY=f.sub(y,f.mul(p(v[20]),correction));
    const latitudeX=f.add(z,f.mul(p(v[21]),correction));
    const cx=f.add(p(v[16]),f.mul(boundReferenceSmallAngle(x,h),p(v[18])));
    const cy=f.add(p(v[17]),f.mul(boundReferenceSmallAngle(latitudeY,latitudeX),p(v[19])));
    if(cx.min<v[15]||cx.max>v[7]-1-v[15]||cy.min<v[15]||cy.max>v[11]-1-v[15])
      return unknown('Actor plateau not enclosed over triangle AABB');
    const cellX=Math.floor(cx.min),cellY=Math.floor(cy.min);
    if(singleCell&&(cellX!==Math.floor(cx.max)||cellY!==Math.floor(cy.max)))return unknown('Single source cell not enclosed');
    const radial=camera.map((x,k)=>f.sub(p(x),p(center[k])));
    const length=f.sqrt(selfDot(radial));
    const up=radial.map(x=>f.div(x,length));
    const delta=aabb.map((x,k)=>f.sub(x,p(camera[k])));
    const vertical=f.dot3(delta,up);
    const tangent=delta.map((x,k)=>f.sub(x,f.mul(up[k],vertical)));
    const tt=selfDot(tangent),camH=f.add(p(cameraHeight),vertical),radius=p(bodyRadius);
    const numerator=f.add(f.mul(camH,f.add(f.mul(p(2),radius),camH)),tt);
    const denominator=f.add(f.sqrt(f.add(square(f.add(radius,camH)),tt)),radius);
    const altitude=f.div(numerator,denominator);
    return Object.freeze({status:'bounded',...flags,
      domain:'Entire convex triangle enclosed by world-space AABB; exact-real supplied-frame graph',
      aabb:Object.freeze(aabb),coordinates:Object.freeze({x:cx,y:cy}),
      cell:Object.freeze({x:cellX,y:cellY}),actorPlateau:true,actorMaskZero:true,
      ...(!singleCell?{cellRange:Object.freeze({x0:Math.max(0,Math.ceil(cx.min)-1),x1:Math.min(v[7]-1,Math.floor(cx.max)+1),
        y0:Math.max(0,Math.ceil(cy.min)-1),y1:Math.min(v[11]-1,Math.floor(cy.max)+1)})}:{}),
      altitude,arithmetic:'outward-f64-real-reference-v1'});
  }catch(error){
    if(!(error instanceof RangeError))throw error;
    return unknown(error.message);
  }
}
