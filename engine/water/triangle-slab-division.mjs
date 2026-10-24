/** Point-divisor slab specialization; unsupported inputs keep canonical math. */
export const triangleSlabDivisionSource=/* wgsl */`
struct TriangleSlabDivision { lo:f32, hi:f32, valid:u32 }
fn triangleSlabDivideReference(near:OccupiedClipInterval,far:OccupiedClipInterval,denom:f32)->TriangleSlabDivision {
  let lower=occupiedIntervalDividePositive(near,occupiedIntervalExact(denom));
  let upper=occupiedIntervalDividePositive(far,occupiedIntervalExact(denom));
  if(!occupiedIntervalAdmitted(lower)||!occupiedIntervalAdmitted(upper)){return TriangleSlabDivision(0.0,0.0,0u);}
  return TriangleSlabDivision(lower.lo,upper.hi,1u);
}
fn triangleSlabDivide(near:OccupiedClipInterval,far:OccupiedClipInterval,denom:f32)->TriangleSlabDivision {
  let n=vec4f(near.lo,near.hi,far.lo,far.hi);let magnitude=abs(n);let zero=n==vec4f(0.0);
  if(occupiedIntervalAdmitted(near)&&occupiedIntervalAdmitted(far)&&denom>=1e-8&&denom<=1.0
    &&all(magnitude<=vec4f(1e12))&&all(zero|(magnitude>=vec4f(1e-20)))){
    // Canonical scalar division treats either signed zero as exact positive zero.
    if(denom==1.0){
      let exact=select(n,vec4f(0.0),zero);
      return TriangleSlabDivision(min(exact.x,exact.y),max(exact.z,exact.w),1u);
    }
    let divided=vec4f(n.x/denom,n.y/denom,n.z/denom,n.w/denom);
    let q=select(divided,vec4f(0.0),zero);let raw=bitcast<vec4u>(q);let bits=raw&vec4u(0x7fffffffu);
    if(all(zero|((bits>=vec4u(0x00800008u))&(bits<=vec4u(0x7f7ffff7u))))){
      // Zero lanes use a harmless normal encoding before integer expansion.
      let safe=select(raw,vec4u(0x3f800000u),zero);let negative=(safe&vec4u(0x80000000u))!=vec4u(0u);
      let lower=select(bitcast<vec4f>(select(safe-vec4u(8u),safe+vec4u(8u),negative)),vec4f(0.0),zero);
      let upper=select(bitcast<vec4f>(select(safe+vec4u(8u),safe-vec4u(8u),negative)),vec4f(0.0),zero);
      return TriangleSlabDivision(min(lower.x,lower.y),max(upper.z,upper.w),1u);
    }
  }
  return triangleSlabDivideReference(near,far,denom);
}
`;
