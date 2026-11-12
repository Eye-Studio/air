import * as f from './f64-reference-interval.mjs';
const point=x=>f.interval(x,x),zero=point(0),two=point(2);
export const constant=x=>({value:point(x),speed:zero});
export const add=(a,b)=>({value:f.add(a.value,b.value),speed:f.add(a.speed,b.speed)});
export const sub=(a,b)=>({value:f.sub(a.value,b.value),speed:f.sub(a.speed,b.speed)});
export const mul=(a,b)=>({value:f.mul(a.value,b.value),speed:f.add(f.mul(a.speed,b.value),f.mul(a.value,b.speed))});
export function square(a){
  const v=f.mul(a.value,a.value);
  return {value:f.interval(Math.max(0,v.min),v.max),speed:f.mul(two,f.mul(a.value,a.speed))};
}
export const divide=(a,b)=>({value:f.div(a.value,b.value),
  speed:f.div(f.sub(f.mul(a.speed,b.value),f.mul(a.value,b.speed)),square(b).value)});
export function root(a){const value=f.sqrt(a.value);return {value,speed:f.div(a.speed,f.mul(two,value))};}
export const dot=(a,b)=>a.reduce((sum,x,i)=>add(sum,mul(x,b[i])),constant(0));
export function normalize(a){
  const norm=a.reduce((sum,x)=>add(sum,square(x)),constant(0));
  const length=root({...norm,value:f.interval(Math.max(0,norm.value.min),norm.value.max)});
  return a.map(x=>divide(x,length));
}
export function angleSpeed(y,x){
  if(!(x.value.min>0))throw RangeError('Reference angle positive-X domain');
  return f.div(f.sub(f.mul(x.value,y.speed),f.mul(y.value,x.speed)),f.add(square(x).value,square(y).value));
}
