/** OFF nonpolar parent ERP bounds. Requires interval core and airIvPointAtan
 * from point-coordinate-bounds. Unsupported signs/wraps remain UNKNOWN.
 */
export const parentCoordinateBoundsWgsl=`
struct AirParentCoordinateBounds { latitude:vec2f,longitude:vec2f,x:vec2f,rawY:vec2f, }
struct AirParentVectorBounds { x:vec2f,y:vec2f,z:vec2f, }
fn airParentNormalize(x:vec2f,y:vec2f,z:vec2f)->AirParentVectorBounds {
  let sq=airIvDot3(x,y,z,x,y,z);
  if(!airIvValid(sq)){return AirParentVectorBounds(airIvInvalid(),airIvInvalid(),airIvInvalid());}
  let length=airIvSqrt(vec2f(max(0.0,sq.x),max(0.0,sq.y)));
  return AirParentVectorBounds(airIvDiv(x,length),airIvDiv(y,length),airIvDiv(z,length));
}
fn airParentAsin(value:vec2f)->vec2f {
  if(!airIvValid(value)||value.x < -0.99||value.y>0.99){return airIvInvalid();}
  let square=airIvMul(value,value);if(!airIvValid(square)){return airIvInvalid();}
  let root=airIvSqrt(airIvSub(airIvPoint(1.0),vec2f(max(0.0,square.x),square.y)));
  let inherited=airIvPointAtan(value,root);if(!airIvValid(inherited)){return airIvInvalid();}
  // I encloses both exact asin and the allowed inherited atan2/root graph.
  // Its whole width bounds their distance; include the WORSE absolute floor.
  let reserve=airIvAdd(airIvSub(airIvPoint(inherited.y),airIvPoint(inherited.x)),airIvPoint(0.0000681));
  if(!airIvValid(reserve)){return airIvInvalid();}
  return airIvAdd(inherited,vec2f(-reserve.y,reserve.y));
}
fn airParentCoordinateBounds(camera:vec3f,center:vec3f,radius:f32,cameraHeight:f32,origin:vec3f,direction:vec3f,time:vec2f,width:u32,height:u32)->AirParentCoordinateBounds {
  let bad=AirParentCoordinateBounds(airIvInvalid(),airIvInvalid(),airIvInvalid(),airIvInvalid());
  if(!airIvValid(time)||time.x<0.0||time.y>1e7||radius<1e5||radius>1e8||cameraHeight < -12000.0||cameraHeight>1e7
    ||width<2u||width>4320u||height<2u||height>2160u){return bad;}
  let up=airParentNormalize(airIvSub(airIvPoint(camera.x),airIvPoint(center.x)),airIvSub(airIvPoint(camera.y),airIvPoint(center.y)),airIvSub(airIvPoint(camera.z),airIvPoint(center.z)));
  let rh=airIvAdd(airIvPoint(radius),airIvPoint(cameraHeight));
  let dx=airIvSub(airIvAdd(airIvPoint(origin.x),airIvMul(airIvPoint(direction.x),time)),airIvPoint(camera.x));
  let dy=airIvSub(airIvAdd(airIvPoint(origin.y),airIvMul(airIvPoint(direction.y),time)),airIvPoint(camera.y));
  let dz=airIvSub(airIvAdd(airIvPoint(origin.z),airIvMul(airIvPoint(direction.z),time)),airIvPoint(camera.z));
  let dir=airParentNormalize(airIvAdd(airIvMul(up.x,rh),dx),airIvAdd(airIvMul(up.y,rh),dy),airIvAdd(airIvMul(up.z,rh),dz));
  if(!airIvValid(dir.x)||!airIvValid(dir.y)||!airIvValid(dir.z)||dir.z.x<1.1754943508222875e-38
    ||!(dir.x.x>=1.1754943508222875e-38||dir.x.y<=-1.1754943508222875e-38)
    ||!(dir.y.x>=1.1754943508222875e-38||dir.y.y<=-1.1754943508222875e-38)){return bad;}
  let latitude=airIvMul(airParentAsin(dir.y),airIvPoint(57.295779513082322865));
  let longitude=airIvMul(airIvPointAtan(dir.x,dir.z),airIvPoint(57.295779513082322865));
  let lonN=airIvAdd(longitude,airIvPoint(180.0));let quotient=airIvDiv(lonN,airIvPoint(360.0));
  if(!airIvValid(quotient)||quotient.x<0.0||quotient.y>=1.0){return bad;}
  let wrapped=airIvSub(lonN,airIvMul(airIvPoint(360.0),airIvPoint(0.0)));
  if(!airIvValid(wrapped)||wrapped.x<0.0){return bad;}
  let x=airIvSub(airIvMul(airIvDiv(wrapped,airIvPoint(360.0)),airIvPoint(f32(width))),airIvPoint(0.5));
  let rawY=airIvSub(airIvMul(airIvDiv(airIvSub(airIvPoint(90.0),latitude),airIvPoint(180.0)),airIvPoint(f32(height))),airIvPoint(0.5));
  if(!airIvValid(latitude)||!airIvValid(longitude)||!airIvValid(x)||!airIvValid(rawY)){return bad;}
  return AirParentCoordinateBounds(latitude,longitude,x,rawY);
}
`;
