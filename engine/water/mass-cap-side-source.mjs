/** Pure point-side WGSL. Caller concatenates liquid-mass-cap-ray helpers first. No bindings. */
export function createMassCapSideWGSL() {
  return `
// Closed packed water: |p-center|<=radius AND p.y>=floorY. Not a ray interval.
// Sphere one-sided: certified exact residual==0 uses signed d·oc; exact d·oc==0 is outward because
// q(t)=t^2 |d|^2 >0. Floor exact plane uses closed halfspace (d.y==0 stays water
// when strictly inside the sphere). Rim is the AND of both. Near cancellation -> -1.
fn massCapSideExactDot(a:vec3f,b:vec3f)->vec2f{
  let x=massCapRayPairProduct(a.x,b.x);let y=massCapRayPairProduct(a.y,b.y);let z=massCapRayPairProduct(a.z,b.z);
  let products=vec3f(x.x,y.x,z.x);
  if(any(vec3f(x.y,y.y,z.y)!=vec3f(0.0))||!massCapRayFinite3(products)){return vec2f(0.0);}
  // Below this band an FTZ low residual cannot prove an exact product.
  if(any((products!=vec3f(0.0))&(abs(products)<vec3f(5.421010862427522e-20)))
    ||any((products==vec3f(0.0))&(a!=vec3f(0.0))&(b!=vec3f(0.0)))){return vec2f(0.0);}
  let xy=massCapRayPairAdd(x,y);if(xy.y!=0.0){return vec2f(0.0);}
  let sum=massCapRayPairAdd(xy,z);if(sum.y!=0.0||!massCapRayFinite(sum.x)){return vec2f(0.0);}
  return vec2f(sum.x,1.0);
}
fn massCapSideExactOffset(p:vec3f,c:vec3f)->bool{
  // Unequal tiny inputs can differ by a subnormal erased by FTZ, including
  // the compensated low lane. Zero residual alone is not an exactness proof.
  if(any((p!=c)&(p!=vec3f(0.0))&(c!=vec3f(0.0))
    &(min(abs(p),abs(c))<vec3f(5.421010862427522e-20)))){return false;}
  let offset=p-c;
  if(!massCapRayOrdinary3(offset)||any((offset==vec3f(0.0))&(p!=c))){return false;}
  return massCapRayPairAdd(vec2f(p.x,0.0),vec2f(-c.x,0.0)).y==0.0
    &&massCapRayPairAdd(vec2f(p.y,0.0),vec2f(-c.y,0.0)).y==0.0
    &&massCapRayPairAdd(vec2f(p.z,0.0),vec2f(-c.z,0.0)).y==0.0;
}
fn massCapPointSide(center:vec3f,floorY:f32,radius:f32,p:vec3f,direction:vec3f)->i32{
  if(!massCapRayOrdinary3(center)||!massCapRayOrdinary3(p)||!massCapRayOrdinary3(direction)
    ||!massCapRayOrdinary(floorY)||!massCapRayOrdinary(radius)){return -1;}
  if(!massCapRayLocal(center)||!massCapRayLocal(p)||!massCapRayFinite3(direction)
    ||!massCapRayFinite(floorY)||abs(floorY)>MASS_CAP_RAY_LOCAL
    ||!massCapRayFinite(radius)||!(radius>0.0&&radius<=1.0)){return -1;}
  let a=dot(direction,direction);
  if(!(a>0.0)||!massCapRayFinite(a)){return -1;}
  let oc=p-center;
  if(!massCapRayFinite3(oc)){return -1;}
  let oc2=dot(oc,oc);
  let r2=radius*radius;
  if(!massCapRayOrdinary(r2)||!(r2>0.0)||!massCapRayFinite(oc2)){return -1;}
  let ocError=(abs(p)+abs(center)+abs(oc))*MASS_CAP_RAY_ULP+vec3f(4.0*MASS_CAP_RAY_MIN_NORMAL);
  let guard=dot(2.0*abs(oc)+ocError,ocError)+32.0*MASS_CAP_RAY_ULP*(oc2+r2)
    +16.0*MASS_CAP_RAY_MIN_NORMAL;
  if(!massCapRayFinite(guard)){return -1;}
  let residual=oc2-r2;
  if(!massCapRayFinite(residual)){return -1;}
  var sphere=-1;
  if(residual==0.0){
    let exactSquared=massCapSideExactDot(oc,oc);let exactRadius=massCapRayPairProduct(radius,radius);
    if(!massCapSideExactOffset(p,center)||exactSquared.y!=1.0||exactRadius.y!=0.0
      ||r2<5.421010862427522e-20||exactSquared.x!=exactRadius.x){return -1;}
    let s=dot(direction,oc);
    let dirError=abs(direction)*MASS_CAP_RAY_ULP+vec3f(MASS_CAP_RAY_MIN_NORMAL);
    let sGuard=dot(abs(oc),abs(direction))*(8.0*MASS_CAP_RAY_ULP)
      +dot(ocError,abs(direction))+dot(abs(oc),dirError)+16.0*MASS_CAP_RAY_MIN_NORMAL;
    if(!massCapRayFinite(s)||!massCapRayFinite(sGuard)){return -1;}
    if(s==0.0){
      let exactDot=massCapSideExactDot(oc,direction);
      if(exactDot.y!=1.0||exactDot.x!=0.0){return -1;}sphere=0;
    }
    else if(!(abs(s)>sGuard)){return -1;}
    else{sphere=select(1,0,s>0.0);}
  }else if(!(abs(residual)>guard)){return -1;}
  else{sphere=select(1,0,residual>0.0);}
  let plane=p.y-floorY;
  if(!massCapRayOrdinary(plane)||(plane==0.0&&p.y!=floorY)){return -1;}
  var floorSide=-1;
  if(plane==0.0){floorSide=select(0,1,direction.y>=0.0);}
  else{floorSide=select(0,1,plane>0.0);}
  if(sphere==0||floorSide==0){return 0;}
  if(sphere==1&&floorSide==1){return 1;}
  return -1;
}
`;
}
