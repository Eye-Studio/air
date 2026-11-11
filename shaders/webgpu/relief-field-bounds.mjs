/** OFF v4/parent1 whole-field enclosure. Host admits one immutable finite
 * canonical packet + matching AHE1 sidecars and frame metadata. Targets ONLY
 * finite-angle + exact-one parent-elision source, never unmodified mix graph.
 */
export const reliefFieldBoundsWgsl=`
struct AirReliefFieldBounds {
  field:vec2f,parent:vec2f,altitude:vec2f,mask:vec2f,
  actorHeight:vec2f,actorWeight:vec2f,cameraHeight:vec2f,cameraWeight:vec2f,policy:vec4u,
}
fn airReliefUnknown()->AirReliefFieldBounds {
  let b=airIvInvalid();return AirReliefFieldBounds(b,b,b,b,b,b,b,b,vec4u(0u));
}
fn airReliefFieldBounds(origin:vec3f,direction:vec3f,time:vec2f,bases:vec4u,budget:u32)->AirReliefFieldBounds {
  if(globalRelief[0]!=4.0||globalRelief[1]!=1.0||globalRelief[u32(globalRelief[15])]!=1.0){return airReliefUnknown();}
  let altitude=airRadialAltitudeBounds(uCamPos(),uBodyCenter(),uGravityBodyRadius(),uCameraHeight(),origin,direction,time);
  if(!airIvValid(altitude)){return airReliefUnknown();}
  let actorFrame=globalReliefPointFrame();let actorCoordinate=airPointCoordinateBounds(actorFrame,origin,direction,time);
  let actor=airPointGridBounds(bases.z,actorCoordinate.x,actorCoordinate.y,actorFrame.up.w,budget);
  let moat=globalRelief[u32(globalRelief[15])+38u];
  let mask=airPointActorMaskBounds(actorCoordinate.x,actorCoordinate.y,u32(actorFrame.east.w),u32(actorFrame.north.w),moat);
  if(!airIvValid(actor.height)||!airIvValid(actor.weight)||!airIvValid(mask)){return airReliefUnknown();}
  if(all(actor.weight==vec2f(1.0))&&all(mask==vec2f(0.0))){
    let field=airIvSub(altitude,actor.height);if(!airIvValid(field)){return airReliefUnknown();}
    return AirReliefFieldBounds(field,airIvInvalid(),altitude,mask,actor.height,actor.weight,airIvInvalid(),airIvInvalid(),vec4u(1u,0u,0u,0u));
  }
  let parentCoordinate=airParentCoordinateBounds(uCamPos(),uBodyCenter(),uGravityBodyRadius(),uCameraHeight(),origin,direction,time,u32(globalRelief[2]),u32(globalRelief[3]));
  let parent=airParentGridHeightBounds(parentCoordinate,bases.x,bases.y,globalRelief[9]!=0.0,vec2u(u32(globalRelief[11]),u32(globalRelief[12])),budget);
  if(!airIvValid(parent)){return airReliefUnknown();}
  let cameraFrame=globalReliefPointFrameAt(u32(globalRelief[u32(globalRelief[15])+37u]));
  let cameraCoordinate=airPointCoordinateBounds(cameraFrame,origin,direction,time);
  let camera=airPointGridBounds(bases.w,cameraCoordinate.x,cameraCoordinate.y,cameraFrame.up.w,budget);
  if(!airIvValid(camera.height)||!airIvValid(camera.weight)){return airReliefUnknown();}
  let height=airHeightPolynomialBounds(parent,actor.height,camera.height,actor.weight,camera.weight,mask);
  let field=airIvSub(altitude,height);if(!airIvValid(field)){return airReliefUnknown();}
  return AirReliefFieldBounds(field,parent,altitude,mask,actor.height,actor.weight,camera.height,camera.weight,vec4u(2u,0u,0u,0u));
}
`;
