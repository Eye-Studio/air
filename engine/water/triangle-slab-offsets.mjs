/** Paired plane-minus-origin intervals; no geometry or traversal policy. */
export const triangleSlabOffsetsSource=/* wgsl */`
struct TriangleSlabOffsets { near:OccupiedClipInterval, far:OccupiedClipInterval }
fn triangleSlabOffsetsReference(lo:f32,hi:f32,o:OccupiedClipInterval)->TriangleSlabOffsets{
  // Mirror triangleIBox's origin admission before negation can flush a subnormal.
  if(!occupiedIntervalAdmitted(o)){
    return TriangleSlabOffsets(OccupiedClipInterval(0.0,0.0,0u),OccupiedClipInterval(0.0,0.0,0u));
  }
  let negative=OccupiedClipInterval(-o.hi,-o.lo,o.valid);
  return TriangleSlabOffsets(occupiedIntervalAdd(occupiedIntervalExact(lo),negative),occupiedIntervalAdd(occupiedIntervalExact(hi),negative));
}
fn triangleSlabOffsets(lo:f32,hi:f32,o:OccupiedClipInterval)->TriangleSlabOffsets{
  let endpoints=vec4f(lo,hi,o.lo,o.hi);let magnitude=abs(endpoints);
  if(occupiedIntervalAdmitted(o)&&occupiedClipNormalOrZeroBits(bitcast<u32>(lo))
    &&occupiedClipNormalOrZeroBits(bitcast<u32>(hi))&&all(magnitude<=vec4f(1e12))
    &&all((endpoints==vec4f(0.0))|(magnitude>=vec4f(1e-12)))){
    let left=vec4f(lo,lo,hi,hi);let right=-vec4f(o.hi,o.lo,o.hi,o.lo);
    let leftZero=left==vec4f(0.0);let rightZero=right==vec4f(0.0);let cancel=left==-right;
    let identity=leftZero|rightZero|cancel;
    let sum=vec4f(left.x+right.x,left.y+right.y,left.z+right.z,left.w+right.w);
    // Preserve scalarAdd priority: left zero, then right zero, then cancellation.
    let value=select(select(select(sum,vec4f(0.0),cancel),left,rightZero),right,leftZero);
    let raw=bitcast<vec4u>(value);let bits=raw&vec4u(0x7fffffffu);
    if(all(identity|((bits>=vec4u(0x00800004u))&(bits<=vec4u(0x7f7ffffbu))))){
      let safe=select(raw,vec4u(0x3f800000u),identity);let negative=(safe&vec4u(0x80000000u))!=vec4u(0u);
      let lower=select(bitcast<vec4f>(select(safe-vec4u(4u),safe+vec4u(4u),negative)),value,identity);
      let upper=select(bitcast<vec4f>(select(safe+vec4u(4u),safe-vec4u(4u),negative)),value,identity);
      return TriangleSlabOffsets(OccupiedClipInterval(lower.x,upper.y,1u),OccupiedClipInterval(lower.z,upper.w,1u));
    }
  }
  return triangleSlabOffsetsReference(lo,hi,o);
}
`;
