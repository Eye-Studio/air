/** Four-corner interval multiplication with canonical boundary fallback. */
export const occupiedMultiplyFastSource=/* wgsl */`
fn occupiedIntervalMultiplyFast(a:OccupiedClipInterval,b:OccupiedClipInterval)->OccupiedClipInterval{
  let endpoints=vec4f(a.lo,a.hi,b.lo,b.hi);let magnitude=abs(endpoints);
  if(occupiedIntervalAdmitted(a)&&occupiedIntervalAdmitted(b)
    &&all(magnitude<=vec4f(1e12))&&all((endpoints==vec4f(0.0))|(magnitude>=vec4f(1e-12)))){
    let left=vec4f(a.lo,a.lo,a.hi,a.hi);let right=vec4f(b.lo,b.hi,b.lo,b.hi);
    let zero=(left==vec4f(0.0))|(right==vec4f(0.0));
    let exact=zero|(abs(left)==vec4f(1.0))|(abs(right)==vec4f(1.0));
    let product=vec4f(left.x*right.x,left.y*right.y,left.z*right.z,left.w*right.w);
    let value=select(product,vec4f(0.0),zero);let raw=bitcast<vec4u>(value);let bits=raw&vec4u(0x7fffffffu);
    if(all(zero|((bits>=vec4u(0x00800004u))&(bits<=vec4u(0x7f7ffffbu))))){
      // Arithmetic on zero encodings must not transiently construct a NaN.
      let safe=select(raw,vec4u(0x3f800000u),zero);let negative=(safe&vec4u(0x80000000u))!=vec4u(0u);
      let lower=select(bitcast<vec4f>(select(safe-vec4u(4u),safe+vec4u(4u),negative)),value,exact);
      let upper=select(bitcast<vec4f>(select(safe+vec4u(4u),safe-vec4u(4u),negative)),value,exact);
      return OccupiedClipInterval(min(min(lower.x,lower.y),min(lower.z,lower.w)),max(max(upper.x,upper.y),max(upper.z,upper.w)),1u);
    }
  }
  return occupiedIntervalEndpointHull(a,b,false);
}
`;
