import {createOccupiedIntervalWGSL} from './occupied-interval-source.mjs';
import {createOccupiedRayClipWGSL} from './occupied-ray-clip-source.mjs';
import {extractUniqueFunction,extractUniqueStruct} from './wgsl-function-source.mjs';
import {triangleSlabDivisionSource} from './triangle-slab-division.mjs';
import {triangleSlabOffsetsSource} from './triangle-slab-offsets.mjs';

// Reuse the existing outward-rounded normal-or-zero arithmetic. Unsupported
// overflow/subnormal arithmetic remains INVALID, never a clear segment.
const clip=createOccupiedRayClipWGSL();
export const triangleLaunchIntervalSource=extractUniqueStruct(clip,'OccupiedClipInterval')+
  ['occupiedClipNormalOrZeroBits','occupiedClipNormalOrZero','occupiedClipStep','occupiedClipExpand']
    .map(name=>extractUniqueFunction(clip,name)).join('\n')+createOccupiedIntervalWGSL()+triangleSlabDivisionSource+triangleSlabOffsetsSource+/* wgsl */`
struct TriangleIntervalVector { x:OccupiedClipInterval, y:OccupiedClipInterval, z:OccupiedClipInterval }
fn triangleINeg(a:OccupiedClipInterval)->OccupiedClipInterval {
  return OccupiedClipInterval(-a.hi,-a.lo,a.valid);
}
fn triangleISub(a:OccupiedClipInterval,b:OccupiedClipInterval)->OccupiedClipInterval {
  return occupiedIntervalAdd(a,triangleINeg(b));
}
fn triangleIVExact(a:vec3f)->TriangleIntervalVector {
  return TriangleIntervalVector(occupiedIntervalExact(a.x),occupiedIntervalExact(a.y),occupiedIntervalExact(a.z));
}
fn triangleIVValid(a:TriangleIntervalVector)->bool {
  return occupiedIntervalAdmitted(a.x)&&occupiedIntervalAdmitted(a.y)&&occupiedIntervalAdmitted(a.z);
}
// Runtime admission keeps shader optimizers from cloning the scalar interval
// kernels for every vector lane in a nested cross/dot expression tree.
fn triangleIVOperation(a:TriangleIntervalVector,b:TriangleIntervalVector,operation:u32)->TriangleIntervalVector {
  var left=array<OccupiedClipInterval,3>(a.x,a.y,a.z);var right=array<OccupiedClipInterval,3>(b.x,b.y,b.z);
  let bad=OccupiedClipInterval(0.0,0.0,0u);var result=array<OccupiedClipInterval,3>(bad,bad,bad);
  let count=min(a.x.valid,1u)*3u;
  for(var axis=0u;axis<count;axis++){
    if(operation==0u){result[axis]=occupiedIntervalAdd(left[axis],right[axis]);}
    else if(operation==1u){result[axis]=triangleISub(left[axis],right[axis]);}
    else{result[axis]=occupiedIntervalMultiply(left[axis],right[axis]);}
  }
  return TriangleIntervalVector(result[0],result[1],result[2]);
}
fn triangleIVSub(a:TriangleIntervalVector,b:TriangleIntervalVector)->TriangleIntervalVector {
  return triangleIVOperation(a,b,1u);
}
fn triangleIVAdd(a:TriangleIntervalVector,b:TriangleIntervalVector)->TriangleIntervalVector {
  return triangleIVOperation(a,b,0u);
}
fn triangleIVScale(a:TriangleIntervalVector,b:OccupiedClipInterval)->TriangleIntervalVector {
  return triangleIVOperation(a,TriangleIntervalVector(b,b,b),2u);
}
fn triangleIVCross(a:TriangleIntervalVector,b:TriangleIntervalVector)->TriangleIntervalVector {
  var left=array<OccupiedClipInterval,3>(a.x,a.y,a.z);var right=array<OccupiedClipInterval,3>(b.x,b.y,b.z);
  let bad=OccupiedClipInterval(0.0,0.0,0u);var result=array<OccupiedClipInterval,3>(bad,bad,bad);
  let count=min(a.x.valid,1u)*3u;
  for(var axis=0u;axis<count;axis++){
    let u=(axis+1u)%3u;let v=(axis+2u)%3u;
    result[axis]=triangleISub(occupiedIntervalMultiply(left[u],right[v]),occupiedIntervalMultiply(left[v],right[u]));
  }
  return TriangleIntervalVector(result[0],result[1],result[2]);
}
fn triangleIVDot(a:TriangleIntervalVector,b:TriangleIntervalVector)->OccupiedClipInterval {
  var left=array<OccupiedClipInterval,3>(a.x,a.y,a.z);var right=array<OccupiedClipInterval,3>(b.x,b.y,b.z);
  var result=OccupiedClipInterval(0.0,0.0,0u);let count=min(a.x.valid,1u)*3u;
  if(count==0u){return result;}
  for(var axis=0u;axis<count;axis++){
    let product=occupiedIntervalMultiply(left[axis],right[axis]);
    if(axis==0u){result=product;}else{result=occupiedIntervalAdd(result,product);}
  }
  return result;
}
fn triangleIAffine(a:vec3f,b:vec3f,c:vec3f,uv:vec2f)->TriangleIntervalVector {
  let base=triangleIVExact(a);
  return triangleIVAdd(triangleIVAdd(base,triangleIVScale(triangleIVSub(triangleIVExact(b),base),occupiedIntervalExact(uv.x))),
    triangleIVScale(triangleIVSub(triangleIVExact(c),base),occupiedIntervalExact(uv.y)));
}
// Conservative potential overlap for ALL starts in origin. Failure never culls.
fn triangleIBox(origin:TriangleIntervalVector,direction:vec3f,lo:vec3f,hi:vec3f,tMax:f32)->bool {
  var starts=array<OccupiedClipInterval,3>(origin.x,origin.y,origin.z);
  var enter=0.0;var exit=tMax;
  for(var axis=0u;axis<3u;axis++){
    let o=starts[axis];let d=direction[axis];
    if(!occupiedIntervalAdmitted(o)){return true;}
    if(d==0.0){if(o.hi<lo[axis]||o.lo>hi[axis]){return false;}continue;}
    let offsets=triangleSlabOffsets(lo[axis],hi[axis],o);
    var near=offsets.near;var far=offsets.far;
    if(d<0.0){let swap=near;near=triangleINeg(far);far=triangleINeg(swap);}
    let range=triangleSlabDivide(near,far,abs(d));
    if(range.valid==0u){return true;}
    enter=max(enter,range.lo);exit=min(exit,range.hi);
    if(enter>exit){return false;}
  }
  return true;
}
// 0 UNKNOWN;1 proven miss for the whole start enclosure;2 proven crossing.
fn triangleIIntersect(origin:TriangleIntervalVector,direction:vec3f,a:vec3f,b:vec3f,c:vec3f,tMax:f32)->u32 {
  let base=triangleIVExact(a);let e1=triangleIVSub(triangleIVExact(b),base);
  let e2=triangleIVSub(triangleIVExact(c),base);let d=triangleIVExact(direction);
  let p=triangleIVCross(d,e2);var determinant=triangleIVDot(e1,p);
  if(!occupiedIntervalAdmitted(determinant)||(determinant.lo<=0.0&&determinant.hi>=0.0)){return 0u;}
  let q0=triangleIVSub(origin,base);let q=triangleIVCross(q0,e1);
  var u=triangleIVDot(q0,p);var v=triangleIVDot(d,q);var distance=triangleIVDot(e2,q);
  if(determinant.hi<0.0){determinant=triangleINeg(determinant);u=triangleINeg(u);v=triangleINeg(v);distance=triangleINeg(distance);}
  let w=triangleISub(triangleISub(determinant,u),v);
  let far=triangleISub(distance,occupiedIntervalMultiply(occupiedIntervalExact(tMax),determinant));
  if(!occupiedIntervalAdmitted(u)||!occupiedIntervalAdmitted(v)||!occupiedIntervalAdmitted(w)
    ||!occupiedIntervalAdmitted(distance)||!occupiedIntervalAdmitted(far)){return 0u;}
  if(u.hi<0.0||v.hi<0.0||w.hi<0.0||distance.hi<=0.0||far.lo>=0.0){return 1u;}
  if(u.lo>=0.0&&v.lo>=0.0&&w.lo>=0.0&&distance.lo>0.0&&far.hi<0.0){return 2u;}
  return 0u;
}
`;
