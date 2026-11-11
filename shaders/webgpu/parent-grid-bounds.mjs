/** OFF v1 parent/single-fine height enclosure, not a complete relief field.
 * Requires AirParentCoordinateBounds (latitude,longitude,x,rawY:vec2f), interval
 * core, host-admitted immutable AHE1 packets/query, and point-grid mix/weight
 * helpers. Parent is periodic ERP; polar branches remain UNKNOWN (invalid).
 * Coordinate/packet identity and all canonical texels remain caller-owned.
 * Fine support crossings or uncertain rounded wrap floors reject. No weight
 * output clipping, physical-height clipping, bindings or runtime registration.
 * Corner intervals enclose the real multiaffine blend; an additional UNIFORM
 * reserve scaled by both operands covers interior source mix rounding/FTZ.
 * This avoids assuming extrema of a rounded expression occur at its corners.
 * Full-weight endpoints retain useful operand bounds, not independent P/A
 * interval expansion; they are not assumed arithmetic-bit-exact identities.
 */
export const parentGridBoundsWgsl = `
fn airIvParentGridPhysical(a:vec2f)->bool {
  return airIvValid(a)&&a.x>=-12000.0&&a.y<=12000.0;
}
fn airParentGridBilinear(base:u32,rect:vec4i,budget:u32)->vec2f {
  let raw=heightEnvelopeRect(base,rect,budget).xy;
  let row=airIvMixRawRange(raw);
  let height=airIvMixRawRange(row);
  if(!airIvParentGridPhysical(height)){return airIvInvalid();}return height;
}
fn airIvParentFineMix(parent:vec2f,fine:vec2f,weight:vec2f)->vec2f {
  if(!airIvParentGridPhysical(parent)||!airIvParentGridPhysical(fine)
    ||!airIvValid(weight)||weight.x<0.0||weight.y>1.0){return airIvInvalid();}
  var reference=airIvInvalid();var have=false;
  for(var pi=0u;pi<2u;pi++){for(var fi=0u;fi<2u;fi++){for(var wi=0u;wi<2u;wi++){
    let p=airIvPoint(parent[pi]);let a=airIvPoint(fine[fi]);let w=airIvPoint(weight[wi]);
    let corner=airIvAdd(airIvMul(p,airIvSub(airIvPoint(1.0),w)),airIvMul(a,w));
    if(!airIvValid(corner)){return airIvInvalid();}
    if(have){reference=airIvHull(reference,corner);}else{reference=corner;}have=true;
  }}}
  // 2^-14 exceeds gamma64*3. The normal reserve also includes flushed weights
  // amplified by either input height. Interval ops cover reserve evaluation.
  let magnitude=max(max(abs(parent.x),abs(parent.y)),max(abs(fine.x),abs(fine.y)));
  let reserve=airIvAdd(airIvMul(airIvPoint(magnitude),airIvPoint(0.00006103515625)),
    airIvMul(airIvPoint(max(1.0,magnitude)),airIvPoint(1.2037062152420224e-35)));
  if(!airIvValid(reserve)){return airIvInvalid();}
  let result=airIvAdd(reference,vec2f(-reserve.y,reserve.y));
  if(!airIvParentGridPhysical(result)){return airIvInvalid();}return result;
}
fn airParentGridHeightBounds(coordinates:AirParentCoordinateBounds,parentBase:u32,fineBase:u32,fineEnabled:bool,fineTile:vec2u,budget:u32)->vec2f {
  if(!airIvValid(coordinates.latitude)||!airIvValid(coordinates.longitude)
    ||!airIvValid(coordinates.x)||!airIvValid(coordinates.rawY)){return airIvInvalid();}
  let size=vec2u(heightEnvelopes[parentBase+2u],heightEnvelopes[parentBase+3u]);
  if(any(size<vec2u(2u))||size.x>4320u||size.y>2160u||heightEnvelopes[parentBase+4u]!=1u){return airIvInvalid();}
  if(coordinates.rawY.x<0.0||coordinates.rawY.y>f32(size.y-1u)){return airIvInvalid();}
  // Validate before any float->i32 conversion; leave room for +2 neighbors.
  if(coordinates.x.x < -536870880.0||coordinates.x.y>536870880.0){return airIvInvalid();}
  if(fineEnabled){
    if(heightEnvelopes[fineBase+2u]!=602u||heightEnvelopes[fineBase+3u]!=602u
      ||heightEnvelopes[fineBase+4u]!=0u||fineTile.x>71u||fineTile.y<1u||fineTile.y>33u){return airIvInvalid();}
  }
  let rect=vec4i(i32(floor(coordinates.x.x)),i32(floor(coordinates.rawY.x)),
    i32(floor(coordinates.x.y))+2,i32(floor(coordinates.rawY.y))+2);
  let coarse=airParentGridBilinear(parentBase,rect,budget);
  if(!airIvValid(coarse)||!fineEnabled){return coarse;}
  let eastBeforeWrap=airIvSub(airIvAdd(coordinates.longitude,airIvPoint(180.0)),
    airIvMul(airIvPoint(f32(fineTile.x)),airIvPoint(5.0)));
  let quotient=airIvDiv(eastBeforeWrap,airIvPoint(360.0));
  if(!airIvValid(quotient)){return airIvInvalid();}
  let wrap=floor(quotient.x);
  if(wrap!=floor(quotient.y)){return airIvInvalid();}
  let east=airIvSub(eastBeforeWrap,airIvMul(airIvPoint(360.0),airIvPoint(wrap)));
  let north=airIvSub(airIvSub(airIvPoint(90.0),airIvMul(airIvPoint(f32(fineTile.y)),airIvPoint(5.0))),coordinates.latitude);
  if(!airIvValid(east)||!airIvValid(north)){return airIvInvalid();}
  if(east.y<=0.0||east.x>=10.0||north.y<=0.0||north.x>=10.0){return coarse;}
  if(east.x<=0.0||east.y>=10.0||north.x<=0.0||north.y>=10.0){return airIvInvalid();}
  let wx=airIvPointAxisWeight(east,10.0,0.5);let wy=airIvPointAxisWeight(north,10.0,0.5);
  if(!airIvValid(wx)||!airIvValid(wy)){return airIvInvalid();}
  var weight=airIvMul(wx,wy);
  if(all(wx==vec2f(0.0))||all(wy==vec2f(0.0))){weight=vec2f(0.0);}
  else if(all(wx==vec2f(1.0))&&all(wy==vec2f(1.0))){weight=vec2f(1.0);}
  if(!airIvValid(weight)){return airIvInvalid();}if(weight.y<=0.0){return coarse;}
  if(weight.x<0.0||weight.y>1.0){return airIvInvalid();}
  let cx=airIvAdd(airIvMul(east,airIvPoint(60.0)),airIvPoint(0.5));
  let cy=airIvAdd(airIvMul(north,airIvPoint(60.0)),airIvPoint(0.5));
  if(!airIvValid(cx)||!airIvValid(cy)){return airIvInvalid();}
  let cell=vec4f(floor(cx.x),floor(cy.x),floor(cx.y),floor(cy.y));
  if(cell.x<0.0||cell.y<0.0||cell.z>600.0||cell.w>600.0){return airIvInvalid();}
  let fineRect=vec4i(i32(cell.x),i32(cell.y),i32(cell.z)+2,i32(cell.w)+2);
  let fine=airParentGridBilinear(fineBase,fineRect,budget);
  return airIvParentFineMix(coarse,fine,weight);
}
`;
