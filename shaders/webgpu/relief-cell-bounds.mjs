/** OFF single-cell tightening. Same source mix reserve as parent/fine blend;
 * direct leaves preserve FTZ envelopes. Unsupported cells fall back unchanged.
 */
export const reliefCellBoundsWgsl=`
fn airReliefCellLeaf(base:u32,x:i32,y:i32)->vec2f {
  let width=i32(heightEnvelopes[base+2u]);let height=i32(heightEnvelopes[base+3u]);
  var ix=clamp(x,0,width-1);
  if(heightEnvelopes[base+4u]==1u){ix=((x%width)+width)%width;}
  let iy=clamp(y,0,height-1);let table=heightEnvelopes[base+6u];
  let offset=heightEnvelopes[base+table];
  return heightEnvelopeLeaf(base,offset+u32(iy*width+ix));
}
fn airReliefCellBounds(base:u32,x:vec2f,y:vec2f,fallback:vec2f)->vec2f {
  if(!airIvValid(x)||!airIvValid(y)||any(abs(vec4f(x,y))>vec4f(536870880.0))){return fallback;}
  let cx=floor(x.x);let cy=floor(y.x);
  if(cx!=floor(x.y)||cy!=floor(y.y)){return fallback;}
  let tx=airIvSub(x,airIvPoint(cx));let ty=airIvSub(y,airIvPoint(cy));
  if(!airIvValid(tx)||!airIvValid(ty)||tx.x<0.0||tx.y>1.0||ty.x<0.0||ty.y>1.0){return fallback;}
  let a=airReliefCellLeaf(base,i32(cx),i32(cy));let b=airReliefCellLeaf(base,i32(cx)+1,i32(cy));
  let c=airReliefCellLeaf(base,i32(cx),i32(cy)+1);let d=airReliefCellLeaf(base,i32(cx)+1,i32(cy)+1);
  let row0=airIvParentFineMix(a,b,tx);let row1=airIvParentFineMix(c,d,tx);
  let tight=airIvParentFineMix(row0,row1,ty);
  if(!airIvValid(tight)){return fallback;}
  // Intersection of independently conservative enclosures remains conservative.
  if(!airIvValid(fallback)){return tight;}
  let result=vec2f(max(fallback.x,tight.x),min(fallback.y,tight.y));
  if(!airIvValid(result)){return fallback;}return result;
}
`;
