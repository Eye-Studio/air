/** OFF bounds for the explicit finite-angle point-coordinate graph. Requires
 * f32IntervalCoreWgsl and the canonical PointHeightFrame declaration. Invalid
 * intervals propagate as UNKNOWN; no terrain/visibility or runtime admission.
 */
export const pointCoordinateBoundsWgsl = `
struct AirPointCoordinateBounds { x:vec2f,y:vec2f, }
fn airIvPointAtan(y:vec2f,x:vec2f)->vec2f {
  if(!airIvValid(y)||!airIvValid(x)||x.x<1.1754943508222875e-38||x.y>8.507059173023462e37
    ||!(y.x>=1.1754943508222875e-38||y.y<=-1.1754943508222875e-38)){return vec2f(1.0,-1.0);}
  let a=airIvHull(airIvPoint(atan2(y.x,x.x)),airIvPoint(atan2(y.x,x.y)));
  let b=airIvHull(airIvPoint(atan2(y.y,x.x)),airIvPoint(atan2(y.y,x.y)));
  let raw=airIvHull(a,b);
  // Two atan2 errors (bound computation and source), plus reserve arithmetic.
  // 2^-8 exceeds two 4096ULP relative allowances with normal/FTZ floor.
  let reserve=airIvAdd(airIvMul(airIvPoint(max(abs(raw.x),abs(raw.y))),airIvPoint(0.00390625)),airIvPoint(1.504632769052528e-36));
  if(!airIvValid(raw)||!airIvValid(reserve)){return vec2f(1.0,-1.0);}
  return airIvAdd(raw,vec2f(-reserve.y,reserve.y));
}
fn airIvFinitePointAngle(y:vec2f,x:vec2f)->vec2f {
  if(!airIvValid(y)||!airIvValid(x)){return vec2f(1.0,-1.0);}
  if(x.x<1.0){if(x.y>=1.0){return vec2f(1.0,-1.0);}return airIvPointAtan(y,x);}
  if(x.y>8.507059173023462e37){return vec2f(1.0,-1.0);}
  let lowThreshold=x.x*0.000244140625;let highThreshold=x.y*0.000244140625;
  if(max(abs(y.x),abs(y.y))<=lowThreshold){return airIvDiv(y,x);}
  var minY=0.0;if(y.x>0.0){minY=y.x;}else if(y.y<0.0){minY=-y.y;}
  if(minY>highThreshold){return airIvPointAtan(y,x);}
  var result=vec2f(1.0,-1.0);var have=false;
  let linear=vec2f(max(y.x,-highThreshold),min(y.y,highThreshold));
  if(linear.x<=linear.y){result=airIvDiv(linear,x);if(!airIvValid(result)){return vec2f(1.0,-1.0);}have=true;}
  let positive=vec2f(max(y.x,lowThreshold),y.y);
  if(positive.x<=positive.y){
    let bound=airIvPointAtan(positive,x);if(!airIvValid(bound)){return vec2f(1.0,-1.0);}
    if(have){result=airIvHull(result,bound);}else{result=bound;}have=true;
  }
  let negative=vec2f(y.x,min(y.y,-lowThreshold));
  if(negative.x<=negative.y){
    let bound=airIvPointAtan(negative,x);if(!airIvValid(bound)){return vec2f(1.0,-1.0);}
    if(have){result=airIvHull(result,bound);}else{result=bound;}have=true;
  }
  if(!have){return vec2f(1.0,-1.0);}return result;
}
fn airIvPointSquare(a:vec2f)->vec2f {
  let b=airIvMul(a,a);if(!airIvValid(b)){return vec2f(1.0,-1.0);}return vec2f(max(0.0,b.x),b.y);
}
fn airPointCoordinateBounds(frame:PointHeightFrame,origin:vec3f,direction:vec3f,time:vec2f)->AirPointCoordinateBounds {
  let bad=AirPointCoordinateBounds(vec2f(1.0,-1.0),vec2f(1.0,-1.0));
  if(frame.contract.x!=1.0||frame.contract.y!=3855.0||frame.anchor.w<100000.0||frame.anchor.w>1e8
    ||!airIvValid(time)||time.x<0.0||time.y>1e7){return bad;}
  let qx=airIvSub(airIvAdd(airIvPoint(origin.x),airIvMul(airIvPoint(direction.x),time)),airIvPoint(frame.anchor.x));
  let qy=airIvSub(airIvAdd(airIvPoint(origin.y),airIvMul(airIvPoint(direction.y),time)),airIvPoint(frame.anchor.y));
  let qz=airIvSub(airIvAdd(airIvPoint(origin.z),airIvMul(airIvPoint(direction.z),time)),airIvPoint(frame.anchor.z));
  let x=airIvDot3(qx,qy,qz,airIvPoint(frame.east.x),airIvPoint(frame.east.y),airIvPoint(frame.east.z));
  let y=airIvDot3(qx,qy,qz,airIvPoint(frame.north.x),airIvPoint(frame.north.y),airIvPoint(frame.north.z));
  let z=airIvAdd(airIvPoint(frame.anchor.w),airIvDot3(qx,qy,qz,airIvPoint(frame.up.x),airIvPoint(frame.up.y),airIvPoint(frame.up.z)));
  let s=airIvPoint(frame.projection.x);let c=airIvPoint(frame.projection.y);
  let h=airIvSub(airIvMul(c,z),airIvMul(s,y));if(!airIvValid(h)||h.x<=0.0){return bad;}
  let xx=airIvPointSquare(x);
  let correction=airIvDiv(xx,airIvAdd(airIvSqrt(airIvAdd(airIvPointSquare(h),xx)),h));
  let longitude=airIvFinitePointAngle(x,h);
  let latitude=airIvFinitePointAngle(airIvSub(y,airIvMul(s,correction)),airIvAdd(z,airIvMul(c,correction)));
  let cx=airIvAdd(airIvPoint(frame.grid.x),airIvMul(longitude,airIvPoint(frame.grid.z)));
  let cy=airIvAdd(airIvPoint(frame.grid.y),airIvMul(latitude,airIvPoint(frame.grid.w)));
  if(!airIvValid(cx)||!airIvValid(cy)){return bad;}return AirPointCoordinateBounds(cx,cy);
}
`;
