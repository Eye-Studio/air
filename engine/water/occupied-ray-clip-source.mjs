/** Binding-free conservative slab times. Not a start-cell or optical witness. */
export function createOccupiedRayClipWGSL(){
  return `
struct OccupiedClipInterval{lo:f32,hi:f32,valid:u32}
struct OccupiedClipSlab{enter:vec2f,exit:vec2f,valid:u32,miss:u32}
struct OccupiedClipBox{enter:vec2f,exit:vec2f,valid:u32,uncertain:u32,miss:u32}
fn occupiedClipNormalOrZeroBits(bits:u32)->bool{
  let magnitude=bits&0x7fffffffu;
  return magnitude==0u||(magnitude>=0x00800000u&&magnitude<0x7f800000u);
}
fn occupiedClipNormalOrZero(value:f32)->bool{
  return occupiedClipNormalOrZeroBits(bitcast<u32>(value));
}
fn occupiedClipStep(value:f32,up:bool)->f32{
  let raw=bitcast<u32>(value);
  if((raw&0x7fffffffu)==0u){return bitcast<f32>(select(0x80000001u,1u,up));}
  return bitcast<f32>(select(raw-1u,raw+1u,((raw&0x80000000u)!=0u)!=up));
}
fn occupiedClipExpand(value:f32,steps:u32)->OccupiedClipInterval{
  let raw=bitcast<u32>(value);let magnitude=raw&0x7fffffffu;
  // Within one finite normal sign range, adjacent floats have adjacent bits.
  // Keep the original walk for zero, subnormal, overflow and large-step cases.
  if(steps<=0x007fffffu&&magnitude>=0x00800000u+steps&&magnitude<=0x7f7fffffu-steps){
    let negative=(raw&0x80000000u)!=0u;
    let lo=select(raw-steps,raw+steps,negative);
    let hi=select(raw+steps,raw-steps,negative);
    return OccupiedClipInterval(bitcast<f32>(lo),bitcast<f32>(hi),1u);
  }
  var lo=value;var hi=value;
  for(var i=0u;i<steps;i++){
    lo=occupiedClipStep(lo,false);hi=occupiedClipStep(hi,true);
  }
  if(!occupiedClipNormalOrZero(lo)||!occupiedClipNormalOrZero(hi)){
    return OccupiedClipInterval(0.0,0.0,0u);
  }
  return OccupiedClipInterval(lo,hi,1u);
}
fn occupiedClipPlaneTime(plane:f32,origin:f32,direction:f32)->OccupiedClipInterval{
  let unsupported=OccupiedClipInterval(0.0,0.0,0u);
  if(!occupiedClipNormalOrZero(plane)||!occupiedClipNormalOrZero(origin)
    ||!occupiedClipNormalOrZero(direction)||direction==0.0
    ||abs(direction)>8.507059173023462e37){return unsupported;}
  if(plane==origin){return OccupiedClipInterval(0.0,0.0,1u);}
  let difference=occupiedAddPolynomial(vec4f(plane,0.0,0.0,0.0),vec4f(-origin,0.0,0.0,0.0));
  if(difference.valid==0u||!occupiedClipNormalOrZero(difference.coefficients.x)
    ||difference.coefficients.x==0.0){return unsupported;}
  // Correctly-rounded subtraction is enclosed by adjacent represented values.
  let delta=occupiedClipExpand(difference.coefficients.x,1u);
  if(delta.valid==0u){return unsupported;}
  let magnitude=max(abs(delta.lo),abs(delta.hi));
  // Keep division and its outward interval finite before executing arithmetic.
  if(abs(direction)<1.0&&magnitude>1.7014117331926443e38*abs(direction)){return unsupported;}
  var a=delta.lo;var b=delta.hi;
  if(direction<0.0){a=delta.hi;b=delta.lo;}
  let lower=a/direction;let upper=b/direction;
  if(!occupiedClipNormalOrZero(lower)||!occupiedClipNormalOrZero(upper)
    ||lower==0.0||upper==0.0){return unsupported;}
  // WGSL division allows 2.5 ULP. Eight neighbors cover that error even across
  // a binade where one adjacent spacing is half the other spacing.
  let lowInterval=occupiedClipExpand(lower,8u);
  let highInterval=occupiedClipExpand(upper,8u);
  if(lowInterval.valid==0u||highInterval.valid==0u){return unsupported;}
  return OccupiedClipInterval(lowInterval.lo,highInterval.hi,1u);
}
fn occupiedClipAxis(origin:f32,direction:f32,lo:f32,hi:f32)->OccupiedClipSlab{
  if(direction==0.0){
    if(origin<lo||origin>hi){return OccupiedClipSlab(vec2f(0.0),vec2f(0.0),1u,1u);}
    return OccupiedClipSlab(vec2f(-3.4028234663852886e38),vec2f(3.4028234663852886e38),1u,0u);
  }
  let nearPlane=select(hi,lo,direction>0.0);
  let farPlane=select(lo,hi,direction>0.0);
  let enter=occupiedClipPlaneTime(nearPlane,origin,direction);
  let exit=occupiedClipPlaneTime(farPlane,origin,direction);
  if(enter.valid==0u||exit.valid==0u){return OccupiedClipSlab(vec2f(0.0),vec2f(0.0),0u,0u);}
  return OccupiedClipSlab(vec2f(enter.lo,enter.hi),vec2f(exit.lo,exit.hi),1u,0u);
}
fn occupiedClipBounds(origin:vec3f,direction:vec3f,tMin:f32,tMax:f32,lo:vec3f,hi:vec3f)->OccupiedClipBox{
  let invalid=OccupiedClipBox(vec2f(0.0),vec2f(0.0),0u,0u,0u);
  let uncertain=OccupiedClipBox(vec2f(0.0),vec2f(0.0),0u,1u,0u);
  let miss=OccupiedClipBox(vec2f(0.0),vec2f(0.0),1u,0u,1u);
  if(!occupiedFinite4(bitcast<vec4u>(vec4f(origin,tMin)))
    ||!occupiedFinite4(bitcast<vec4u>(vec4f(direction,tMax)))
    ||!occupiedFinite4(bitcast<vec4u>(vec4f(lo,0.0)))
    ||!occupiedFinite4(bitcast<vec4u>(vec4f(hi,0.0)))){return invalid;}
  let originBits=bitcast<vec3u>(origin);let directionBits=bitcast<vec3u>(direction);
  let loBits=bitcast<vec3u>(lo);let hiBits=bitcast<vec3u>(hi);
  for(var axis=0u;axis<3u;axis++){
    if(!occupiedClipNormalOrZeroBits(originBits[axis])||!occupiedClipNormalOrZeroBits(directionBits[axis])
      ||!occupiedClipNormalOrZeroBits(loBits[axis])||!occupiedClipNormalOrZeroBits(hiBits[axis])){return uncertain;}
  }
  if(!occupiedClipNormalOrZero(tMin)||!occupiedClipNormalOrZero(tMax)){return uncertain;}
  if(tMin<0.0||tMax<tMin||any(lo>hi)||all(direction==vec3f(0.0))){return invalid;}
  var enter=vec2f(tMin);var exit=vec2f(tMax);
  for(var axis=0u;axis<3u;axis++){
    let slab=occupiedClipAxis(origin[axis],direction[axis],lo[axis],hi[axis]);
    if(slab.valid==0u){return uncertain;}
    if(slab.miss!=0u){return miss;}
    enter=max(enter,slab.enter);exit=min(exit,slab.exit);
  }
  if(enter.x>exit.y){return miss;}
  if(enter.y>exit.x){return OccupiedClipBox(enter,exit,0u,1u,0u);}
  return OccupiedClipBox(enter,exit,1u,0u,0u);
}
`;
}
