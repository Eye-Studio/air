import {occupiedMultiplyFastSource} from './occupied-multiply-fast-source.mjs';

/** Signed outward intervals. Compose with occupied sampling and clip once. */
export function createOccupiedIntervalWGSL(){
  return `
fn occupiedIntervalAdmitted(v:OccupiedClipInterval)->bool{
  if(v.valid==0u||!occupiedClipNormalOrZeroBits(bitcast<u32>(v.lo))
    ||!occupiedClipNormalOrZeroBits(bitcast<u32>(v.hi))){return false;}
  return v.lo<=v.hi;
}
fn occupiedIntervalExact(value:f32)->OccupiedClipInterval{
  if(!occupiedClipNormalOrZeroBits(bitcast<u32>(value))){return OccupiedClipInterval(0.0,0.0,0u);}
  return OccupiedClipInterval(value,value,1u);
}
fn occupiedIntervalScalarAdd(a:f32,b:f32)->OccupiedClipInterval{
  let bad=OccupiedClipInterval(0.0,0.0,0u);
  if(!occupiedClipNormalOrZeroBits(bitcast<u32>(a))||!occupiedClipNormalOrZeroBits(bitcast<u32>(b))){return bad;}
  if(a==0.0){return occupiedIntervalExact(b);}
  if(b==0.0){return occupiedIntervalExact(a);}
  if(a==-b){return occupiedIntervalExact(0.0);}
  // Conservative preflight avoids backend-dependent overflow folding.
  if((a>0.0)==(b>0.0)&&max(abs(a),abs(b))>1.7014117331926443e38){return bad;}
  let value=a+b;
  if(!occupiedClipNormalOrZeroBits(bitcast<u32>(value))||value==0.0){return bad;}
  return occupiedClipExpand(value,4u);
}
fn occupiedIntervalAdd(a:OccupiedClipInterval,b:OccupiedClipInterval)->OccupiedClipInterval{
  let bad=OccupiedClipInterval(0.0,0.0,0u);
  if(!occupiedIntervalAdmitted(a)||!occupiedIntervalAdmitted(b)){return bad;}
  let lower=occupiedIntervalScalarAdd(a.lo,b.lo);
  let upper=occupiedIntervalScalarAdd(a.hi,b.hi);
  if(lower.valid==0u||upper.valid==0u){return bad;}
  return OccupiedClipInterval(lower.lo,upper.hi,1u);
}
fn occupiedIntervalScalarMultiply(a:f32,b:f32)->OccupiedClipInterval{
  let bad=OccupiedClipInterval(0.0,0.0,0u);
  if(!occupiedClipNormalOrZeroBits(bitcast<u32>(a))||!occupiedClipNormalOrZeroBits(bitcast<u32>(b))){return bad;}
  if(a==0.0||b==0.0){return occupiedIntervalExact(0.0);}
  if(a==1.0){return occupiedIntervalExact(b);}
  if(b==1.0){return occupiedIntervalExact(a);}
  if(a==-1.0){return occupiedIntervalExact(-b);}
  if(b==-1.0){return occupiedIntervalExact(-a);}
  let x=abs(a);let y=abs(b);
  if(x>1.0&&y>1.7014117331926443e38/x){return bad;}
  if(x<1.0&&y<2.350988701644575e-38/x){return bad;}
  let value=a*b;
  if(!occupiedClipNormalOrZeroBits(bitcast<u32>(value))||value==0.0){return bad;}
  return occupiedClipExpand(value,4u);
}
fn occupiedIntervalScalarDividePositive(a:f32,b:f32)->OccupiedClipInterval{
  let bad=OccupiedClipInterval(0.0,0.0,0u);
  if(!occupiedClipNormalOrZeroBits(bitcast<u32>(a))||!occupiedClipNormalOrZeroBits(bitcast<u32>(b))){return bad;}
  if(b<=0.0){return bad;}
  if(a==0.0){return occupiedIntervalExact(0.0);}
  if(b==1.0){return occupiedIntervalExact(a);}
  let x=abs(a);
  if(b<1.0&&x>1.7014117331926443e38*b){return bad;}
  if(x<1.0&&b>x/2.350988701644575e-38){return bad;}
  let value=a/b;
  if(!occupiedClipNormalOrZeroBits(bitcast<u32>(value))||value==0.0){return bad;}
  return occupiedClipExpand(value,8u);
}
fn occupiedIntervalEndpointHull(a:OccupiedClipInterval,b:OccupiedClipInterval,divide:bool)->OccupiedClipInterval{
  let bad=OccupiedClipInterval(0.0,0.0,0u);
  if(!occupiedIntervalAdmitted(a)||!occupiedIntervalAdmitted(b)){return bad;}
  if(divide&&b.lo<=0.0){return bad;}
  var lo=3.4028234663852886e38;var hi=-3.4028234663852886e38;
  // Enumerate each distinct bit-pattern pair once, preserving signed zeros.
  // Runtime admission still prevents cloning the scalar kernel at each corner.
  let sameA=bitcast<u32>(a.lo)==bitcast<u32>(a.hi);
  let sameB=bitcast<u32>(b.lo)==bitcast<u32>(b.hi);
  let count=min(a.valid,1u)*select(2u,1u,sameA)*select(2u,1u,sameB);
  let xMask=select(2u,1u,sameB);
  for(var k=0u;k<count;k++){
    let x=select(a.lo,a.hi,(k&xMask)!=0u);
    let y=select(b.lo,b.hi,(k&1u)!=0u&&!sameB);
    var r=bad;
    if(divide){r=occupiedIntervalScalarDividePositive(x,y);}
    else{r=occupiedIntervalScalarMultiply(x,y);}
    if(r.valid==0u){return bad;}
    lo=min(lo,r.lo);hi=max(hi,r.hi);
  }
  return OccupiedClipInterval(lo,hi,1u);
}
fn occupiedIntervalMultiply(a:OccupiedClipInterval,b:OccupiedClipInterval)->OccupiedClipInterval{
  return occupiedIntervalMultiplyFast(a,b);
}
fn occupiedIntervalDividePositive(a:OccupiedClipInterval,b:OccupiedClipInterval)->OccupiedClipInterval{
  return occupiedIntervalEndpointHull(a,b,true);
}
`+occupiedMultiplyFastSource;
}
