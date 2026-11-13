import * as f from './f32-coordinate-interval.mjs';
import {normalizeCoordinateIntervals} from './canonical-virtual-ray-interval.mjs';
const point=v=>f.interval(v,v),neg=v=>f.interval(-v.max,-v.min);
const scalar=v=>Number.isFinite(v)&&Math.fround(v)===v;
const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(scalar);

/** CPU operation-model enclosure of intersectGravityBodyShellRange's stable
 * quadratic. Ambiguous discriminant/sign/small-q branches remain UNKNOWN.
 * Uses inherited vector/length normalization and primitive F32 models, not a
 * universal WGSL/compiler certificate. Caller owns the biased origin. */
export function canonicalShellInterval({cameraPosition,bodyCenter,bodyRadius,cameraHeight,
  maximumHeight,origin,direction,minT=0,maxT=1e7}={}){
  const unknown=reason=>Object.freeze({status:'unknown',reason,gpuCertified:false});
  if(![cameraPosition,bodyCenter,origin,direction].every(vector)
    ||![bodyRadius,cameraHeight,maximumHeight].every(scalar)
    ||bodyRadius<1e5||bodyRadius>1e8||Math.abs(cameraHeight)>1e7||Math.abs(maximumHeight)>12000
    ||![minT,maxT].every(Number.isFinite)||minT<0||maxT<minT||maxT>1e7)
    throw RangeError('Finite supported F32 shell frame/ray and finite segment required');
  try{
    const up=normalizeCoordinateIntervals(cameraPosition.map((v,k)=>f.sub(point(v),point(bodyCenter[k]))));
    const rel=origin.map((v,k)=>f.sub(point(v),point(cameraPosition[k])));
    const radial=f.dot3(rel,up),tangent=rel.map((v,k)=>f.sub(v,f.mul(up[k],radial)));
    const radius=f.add(point(bodyRadius),point(maximumHeight));
    const h=f.add(f.add(point(cameraHeight),radial),f.sub(point(bodyRadius),radius));
    const c=f.add(f.mul(h,f.add(f.mul(point(2),radius),h)),f.dot3(tangent,tangent));
    const ray=direction.map(point),a=f.dot3(ray,ray);
    const b=f.add(f.mul(f.add(radius,h),f.dot3(up,ray)),f.dot3(tangent,ray));
    const disc=f.sub(f.mul(b,b),f.mul(a,c));
    if(!(disc.min>0))return unknown('Discriminant is negative or branch-uncertain');
    if(b.min<0&&b.max>=0)return unknown('Stable-root sign branch is uncertain');
    const root=f.sqrt(disc),q=f.sub(neg(b),b.min>=0?root:neg(root));
    if(!(q.min>1e-12||q.max < -1e-12))return unknown('Small-q branch is uncertain');
    const first=f.div(q,a),second=f.div(c,q);
    const entry=f.interval(Math.min(first.min,second.min),Math.min(first.max,second.max));
    const exit=f.interval(Math.max(first.min,second.min),Math.max(first.max,second.max));
    const t0=Math.max(minT,0,entry.min),t1=Math.min(maxT,exit.max);
    if(t1<t0)return unknown('No supported forward shell segment');
    return Object.freeze({status:'bounded',entry,exit,t0,t1,gpuCertified:false,
      arithmeticModel:'canonical-stable-shell-coordinate-primitives-v1'});
  }catch(error){if(error instanceof RangeError)return unknown(error.message);throw error;}
}
