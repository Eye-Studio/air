/** OFF bounds for the canonical camera-relative rational altitude graph.
 * Requires interval core. Affine vertical retains shared ray time and adds
 * explicit source-construction/dot reserves; it is NOT length(pos)-radius.
 * airIvAffineVertical is internal: only the radial wrapper admits time/domain.
 */
export const radialAltitudeBoundsWgsl=`
fn airIvNonnegative(a:vec2f)->vec2f {
  if(!airIvValid(a)){return airIvInvalid();}return vec2f(max(0.0,a.x),max(0.0,a.y));
}
fn airIvMagnitude(a:vec2f)->f32 {return max(abs(a.x),abs(a.y));}
fn airIvAffineVertical(origin:vec3f,direction:vec3f,camera:vec3f,ux:vec2f,uy:vec2f,uz:vec2f,time:vec2f)->vec2f {
  if(!airIvValid(ux)||!airIvValid(uy)||!airIvValid(uz)||!airIvValid(time)
    ||any(abs(origin)>vec3f(1e8))||any(abs(camera)>vec3f(1e8))||any(abs(direction)>vec3f(2.0))){return airIvInvalid();}
  let up=array<vec2f,3>(ux,uy,uz);
  var intercept=airIvPoint(0.0);var slope=airIvPoint(0.0);
  var construction=airIvPoint(0.0);var dotScale=airIvPoint(0.0);var displacement=airIvPoint(0.0);
  for(var i=0u;i<3u;i++){
    if(airIvMagnitude(up[i])>2.0){return airIvInvalid();}
    let a=airIvSub(airIvPoint(origin[i]),airIvPoint(camera[i]));let b=airIvPoint(direction[i]);
    intercept=airIvAdd(intercept,airIvMul(a,up[i]));slope=airIvAdd(slope,airIvMul(b,up[i]));
    let scale=airIvAdd(airIvAdd(airIvPoint(abs(origin[i])),airIvPoint(abs(camera[i]))),airIvMul(airIvPoint(abs(direction[i])),airIvPoint(time.y)));
    // 64u > gamma16; the normal reserve includes input direction flush * time.
    let error=airIvAdd(airIvMul(scale,airIvPoint(0.00000762939453125)),
      airIvMul(airIvAdd(airIvAdd(scale,airIvPoint(time.y)),airIvPoint(2.0)),airIvPoint(3.009265538105056e-36)));
    let exactD=airIvAdd(a,airIvMul(b,time));
    if(!airIvValid(error)||!airIvValid(exactD)){return airIvInvalid();}
    let upper=airIvAdd(airIvPoint(airIvMagnitude(exactD)),airIvPoint(error.y));
    construction=airIvAdd(construction,airIvMul(airIvPoint(error.y),airIvPoint(airIvMagnitude(up[i]))));
    dotScale=airIvAdd(dotScale,airIvMul(upper,airIvPoint(airIvMagnitude(up[i]))));displacement=airIvAdd(displacement,upper);
  }
  let ideal=airIvAdd(intercept,airIvMul(slope,time));
  if(!airIvValid(dotScale)||!airIvValid(displacement)||!airIvValid(construction)){return airIvInvalid();}
  let dotError=airIvAdd(airIvMul(dotScale,airIvPoint(0.0000152587890625)),
    airIvMul(airIvPoint(max(1.0,max(dotScale.y,displacement.y))),airIvPoint(6.018531076210112e-36)));
  let reserve=airIvAdd(construction,dotError);if(!airIvValid(reserve)){return airIvInvalid();}
  return airIvAdd(ideal,vec2f(-reserve.y,reserve.y));
}
fn airRadialAltitudeBounds(camera:vec3f,center:vec3f,radius:f32,cameraHeight:f32,origin:vec3f,direction:vec3f,time:vec2f)->vec2f {
  if(!airIvValid(time)||time.x<0.0||time.y>1e7||radius<1e5||radius>1e8||cameraHeight < -12000.0||cameraHeight>1e7){return airIvInvalid();}
  let rx=airIvSub(airIvPoint(camera.x),airIvPoint(center.x));let ry=airIvSub(airIvPoint(camera.y),airIvPoint(center.y));let rz=airIvSub(airIvPoint(camera.z),airIvPoint(center.z));
  let radialLength=airIvSqrt(airIvNonnegative(airIvDot3(rx,ry,rz,rx,ry,rz)));
  let ux=airIvDiv(rx,radialLength);let uy=airIvDiv(ry,radialLength);let uz=airIvDiv(rz,radialLength);
  let dx=airIvSub(airIvAdd(airIvPoint(origin.x),airIvMul(airIvPoint(direction.x),time)),airIvPoint(camera.x));
  let dy=airIvSub(airIvAdd(airIvPoint(origin.y),airIvMul(airIvPoint(direction.y),time)),airIvPoint(camera.y));
  let dz=airIvSub(airIvAdd(airIvPoint(origin.z),airIvMul(airIvPoint(direction.z),time)),airIvPoint(camera.z));
  let vertical=airIvAffineVertical(origin,direction,camera,ux,uy,uz,time);
  let tx=airIvSub(dx,airIvMul(ux,vertical));let ty=airIvSub(dy,airIvMul(uy,vertical));let tz=airIvSub(dz,airIvMul(uz,vertical));
  let tt=airIvNonnegative(airIvDot3(tx,ty,tz,tx,ty,tz));let h=airIvAdd(airIvPoint(cameraHeight),vertical);let r=airIvPoint(radius);
  let numerator=airIvAdd(airIvMul(h,airIvAdd(airIvMul(airIvPoint(2.0),r),h)),tt);
  let rh=airIvAdd(r,h);let square=airIvNonnegative(airIvMul(rh,rh));
  let root=airIvSqrt(airIvAdd(square,tt));return airIvDiv(numerator,airIvAdd(root,r));
}
`;
