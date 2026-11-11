/** OFF enclosure partition, not a new asin accuracy assumption. Arbitrary
 * finite monotone F32 pivots cover the input, so each original symmetric
 * inherited-error enclosure applies unchanged to its own closed subinterval.
 */
export const parentAsinPartitionWgsl=`
fn airParentAsin(value:vec2f)->vec2f {
  if(!airIvValid(value)||value.x < -0.99||value.y>0.99){return airIvInvalid();}
  if(value.x==value.y){return airParentAsinUnpartitioned(value);}
  var previous=value.x;var result=airIvInvalid();var have=false;
  for(var k=1u;k<=8u;k++){
    var pivot=value.y;
    if(k<8u){pivot=clamp(value.x+(value.y-value.x)*(f32(k)*0.125),previous,value.y);}
    if(!airIvFinite(pivot)||pivot<previous||pivot>value.y){return airParentAsinUnpartitioned(value);}
    let bound=airParentAsinUnpartitioned(vec2f(previous,pivot));
    if(!airIvValid(bound)){return airParentAsinUnpartitioned(value);}
    if(have){result=airIvHull(result,bound);}else{result=bound;have=true;}
    previous=pivot;
  }
  if(previous!=value.y){return airParentAsinUnpartitioned(value);}return result;
}
`;
