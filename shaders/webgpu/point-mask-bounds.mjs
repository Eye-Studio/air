/** OFF actor-moat interval component. Requires f32IntervalCoreWgsl only.
 * Coordinates must enclose the actual pointHeightCoordinate graph selected by
 * the caller. Dimensions are admitted producer integers, not unchecked casts
 * from arbitrary frame metadata. No bindings, frame access or registration.
 * Models max/min outside distances, length via dot/sqrt, then the captured
 * smoothstep polynomial under the core's finite operation/FTZ contracts.
 * Exact zero inside is a source-graph identity. A zero-inclusive squared norm
 * uses zero plus a conservative upper sqrt, never unsupported sqrt(0).
 * Final polynomial output is NOT clipped to [0,1]; callers must check that
 * domain before unit-weight composition. Invalid is UNKNOWN, never a miss.
 * Source/CPU tests are not a GPU, universal compiler or visibility certificate.
 */
export const pointMaskBoundsWgsl = `
fn airIvActorOutside(coordinate:vec2f,last:f32,moat:f32)->vec2f {
  if(!airIvValid(coordinate)){return airIvInvalid();}
  if(coordinate.x>=0.0&&coordinate.y<=last){return vec2f(0.0);}
  let beyond=airIvSub(coordinate,airIvPoint(last));
  if(!airIvValid(beyond)){return airIvInvalid();}
  let negative=vec2f(-coordinate.y,-coordinate.x);
  return vec2f(min(moat,max(max(negative.x,beyond.x),0.0)),
    min(moat,max(max(negative.y,beyond.y),0.0)));
}

fn airIvActorLength(x:vec2f,y:vec2f)->vec2f {
  let square=airIvDot3(x,y,vec2f(0.0),x,y,vec2f(0.0));
  if(!airIvValid(square)){return airIvInvalid();}
  // Repeated operands are nonnegative squares in this declared graph.
  let q=vec2f(max(0.0,square.x),max(0.0,square.y));
  if(q.y==0.0){return vec2f(0.0);}
  if(q.x>0.0){return airIvSqrt(q);}
  let upper=airIvSqrt(vec2f(q.y));
  if(!airIvValid(upper)){return airIvInvalid();}
  return vec2f(0.0,upper.y);
}

fn airPointActorMaskBounds(x:vec2f,y:vec2f,width:u32,height:u32,moat:f32)->vec2f {
  if(!airIvValid(x)||!airIvValid(y)||width<3u||height<3u||width>1025u||height>1025u
    ||!airIvValid(airIvPoint(moat))||moat<1.0||moat>64.0||floor(moat)!=moat){return airIvInvalid();}
  let lastX=f32(width-1u);let lastY=f32(height-1u);
  if(x.x>=0.0&&x.y<=lastX&&y.x>=0.0&&y.y<=lastY){return vec2f(0.0);}
  let ox=airIvActorOutside(x,lastX,moat);let oy=airIvActorOutside(y,lastY,moat);
  let distance=airIvActorLength(ox,oy);
  if(!airIvValid(distance)){return airIvInvalid();}
  let quotient=airIvDiv(distance,airIvPoint(moat));
  if(!airIvValid(quotient)){return airIvInvalid();}
  if(quotient.x>=1.0){return vec2f(1.0);}
  if(quotient.y<=0.0){return vec2f(0.0);}
  let t=vec2f(max(0.0,quotient.x),min(1.0,quotient.y));
  return airIvMul(airIvMul(t,t),airIvSub(airIvPoint(3.0),airIvMul(airIvPoint(2.0),t)));
}
`;
