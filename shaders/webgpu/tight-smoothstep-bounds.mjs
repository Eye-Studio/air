/** OFF component using the existing F32 interval core. Input t already encloses
 * the clamped polynomial argument. Output is NOT clipped. The1e-5 absolute
 * source-graph reserve exceeds gamma16*5 plus FTZ/F64 allowance on [0,1];
 * endpoint evaluation errors are separately enclosed by interval operations. */
export const tightSmoothstepBoundsWgsl=`
fn airIvSmoothstepRaw(t:vec2f)->vec2f {
 return airIvMul(airIvMul(t,t),airIvSub(airIvPoint(3.0),airIvMul(airIvPoint(2.0),t)));
}
fn airIvSmoothstepTight(t:vec2f)->vec2f {
 if(!airIvValid(t)||t.x<0.0||t.y>1.0){return airIvInvalid();}
 let raw=airIvSmoothstepRaw(t);
 let low=airIvSmoothstepRaw(airIvPoint(t.x));let high=airIvSmoothstepRaw(airIvPoint(t.y));
 if(!airIvValid(raw)||!airIvValid(low)||!airIvValid(high)){return airIvInvalid();}
 let monotone=airIvAdd(vec2f(low.x,high.y),vec2f(-0.00001,0.00001));
 if(!airIvValid(monotone)){return airIvInvalid();}
 let result=vec2f(max(raw.x,monotone.x),min(raw.y,monotone.y));
 if(!airIvValid(result)){return airIvInvalid();}return result;
}
`;

export function buildTightSmoothstepBounds(source,functionRange){
 if(typeof source!=='string'||typeof functionRange!=='function'||source.includes('airIvSmoothstepTight'))
  throw TypeError('Fresh interval library and selector required');
 const anchor='return airIvMul(airIvMul(t,t),airIvSub(airIvPoint(3.0),airIvMul(airIvPoint(2.0),t)));';
 for(const name of ['airIvPointAxisWeight','airPointActorMaskBounds']){
  const part=functionRange(source,name);
  if(part.text.split(anchor).length!==2)throw Error('Unique smoothstep graph required: '+name);
  source=source.slice(0,part.start)+part.text.replace(anchor,'return airIvSmoothstepTight(t);')+source.slice(part.end);
 }
 return source+'\n'+tightSmoothstepBoundsWgsl;
}
