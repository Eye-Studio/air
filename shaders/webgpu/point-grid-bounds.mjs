/** OFF pointHeightSample enclosure. Requires interval core and AHE1 query.
 * Height extrema are NOT final field bounds. Host owns canonical/sidecar identity.
 */
export const pointGridBoundsWgsl=`
struct AirPointGridBounds { height:vec2f,weight:vec2f, }
fn airIvMixRawRange(raw:vec2f)->vec2f {
  if(!airIvValid(raw)||raw.x < -12000.0||raw.y>12000.0){return airIvInvalid();}
  let magnitude=max(abs(raw.x),abs(raw.y));
  let relative=airIvMul(airIvPoint(magnitude),airIvPoint(0.00006103515625));
  let flush=airIvMul(airIvPoint(max(1.0,magnitude)),airIvPoint(1.2037062152420224e-35));
  let reserve=airIvAdd(relative,flush);if(!airIvValid(reserve)){return airIvInvalid();}
  return airIvAdd(raw,vec2f(-reserve.y,reserve.y));
}
fn airIvPointAxisWeight(coordinate:vec2f,last:f32,blend:f32)->vec2f {
  let opposite=airIvSub(airIvPoint(last),coordinate);
  if(!airIvValid(coordinate)||!airIvValid(opposite)){return airIvInvalid();}
  let edge=vec2f(min(coordinate.x,opposite.x),min(coordinate.y,opposite.y));
  let quotient=airIvDiv(edge,airIvPoint(blend));if(!airIvValid(quotient)){return airIvInvalid();}
  if(quotient.x>=1.0){return vec2f(1.0);}if(quotient.y<=0.0){return vec2f(0.0);}
  let t=vec2f(max(0.0,quotient.x),min(1.0,quotient.y));
  return airIvMul(airIvMul(t,t),airIvSub(airIvPoint(3.0),airIvMul(airIvPoint(2.0),t)));
}
fn airPointGridBounds(base:u32,x:vec2f,y:vec2f,blend:f32,budget:u32)->AirPointGridBounds {
  let bad=AirPointGridBounds(airIvInvalid(),airIvInvalid());
  if(!airIvValid(x)||!airIvValid(y)||!airIvValid(airIvPoint(blend))){return bad;}
  let size=vec2u(heightEnvelopes[base+2u],heightEnvelopes[base+3u]);let last=vec2f(size)-vec2f(1.0);
  if(any(size<vec2u(3u))||any(size>vec2u(1025u))||heightEnvelopes[base+4u]!=0u
    ||blend<=0.0||blend>min(last.x,last.y)*0.5){return bad;}
  if(x.y<0.0||x.x>last.x||y.y<0.0||y.x>last.y){return AirPointGridBounds(vec2f(0.0),vec2f(0.0));}
  let crossing=x.x<0.0||x.y>last.x||y.x<0.0||y.y>last.y;
  let ix=vec2f(max(0.0,x.x),min(last.x,x.y));let iy=vec2f(max(0.0,y.x),min(last.y,y.y));
  let rect=vec4i(i32(floor(ix.x)),i32(floor(iy.x)),min(i32(size.x),i32(floor(ix.y))+2),min(i32(size.y),i32(floor(iy.y))+2));
  let raw=heightEnvelopeRect(base,rect,budget).xy;
  var height=airIvMixRawRange(airIvMixRawRange(raw));
  let wx=airIvPointAxisWeight(ix,last.x,blend);let wy=airIvPointAxisWeight(iy,last.y,blend);
  if(!airIvValid(height)||!airIvValid(wx)||!airIvValid(wy)||height.x < -12000.0||height.y>12000.0){return bad;}
  var weight=airIvMul(wx,wy);
  if(all(wx==vec2f(0.0))||all(wy==vec2f(0.0))){weight=vec2f(0.0);}
  else if(all(wx==vec2f(1.0))&&all(wy==vec2f(1.0))){weight=vec2f(1.0);}
  if(crossing){height=airIvHull(height,vec2f(0.0));weight=airIvHull(weight,vec2f(0.0));}
  if(!airIvValid(weight)){return bad;}return AirPointGridBounds(height,weight);
}
`;
