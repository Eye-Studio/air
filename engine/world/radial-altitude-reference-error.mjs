import * as f from './f32-coordinate-interval.mjs';
import {boundRadialAltitude} from './radial-altitude-envelope.mjs';

const NORMAL=2**-126,U=2**-23,GAMMA=64*U/(1-64*U);
const point=x=>f.interval(x,x),magnitude=a=>Math.max(Math.abs(a.min),Math.abs(a.max));
const plus=(a,b)=>f.add(point(a),point(b)).max;
const times=(a,b)=>f.mul(point(a),point(b)).max;
const quotient=(a,b)=>f.div(point(a),point(b)).max;
const total=values=>values.reduce(plus,0);
function node(range,error){
  if(!Number.isFinite(error)||error<0)throw RangeError('Nonfinite reference error');
  return {range,error};
}
const round=scale=>plus(times(GAMMA,scale),64*NORMAL);
const input=range=>node(range,range.min<NORMAL&&range.max>-NORMAL?NORMAL:0);
const constant=x=>input(point(x));
function add(a,b){
  const propagated=plus(a.error,b.error);
  return node(f.add(a.range,b.range),plus(propagated,round(total([magnitude(a.range),magnitude(b.range),propagated]))));
}
const neg=a=>node(f.interval(-a.range.max,-a.range.min),a.error);
const sub=(a,b)=>add(a,neg(b));
function mul(a,b){
  const propagated=total([times(magnitude(a.range),b.error),times(magnitude(b.range),a.error),times(a.error,b.error)]);
  const scale=times(plus(magnitude(a.range),a.error),plus(magnitude(b.range),b.error));
  return node(f.mul(a.range,b.range),plus(propagated,round(scale)));
}
function dot(a,b,self=false){
  const range=f.dot3(a.map(x=>x.range),b.map(x=>x.range));
  const propagated=total(a.map((x,i)=>total([times(magnitude(x.range),b[i].error),
    times(magnitude(b[i].range),x.error),times(x.error,b[i].error)])));
  const scale=total(a.map((x,i)=>times(plus(magnitude(x.range),x.error),plus(magnitude(b[i].range),b[i].error))));
  return node(self?f.interval(Math.max(0,range.min),Math.max(0,range.max)):range,plus(propagated,round(scale)));
}
function square(a){const r=mul(a,a);return node(f.interval(Math.max(0,r.range.min),Math.max(0,r.range.max)),r.error);}
function root(a){
  const sourceMin=f.sub(point(a.range.min),point(a.error)).min;
  if(!(sourceMin>0))throw RangeError('Uncertain square root domain');
  const sourceMax=f.add(point(a.range.max),point(a.error)).max;
  const denominator=f.add(f.sqrt(point(a.range.min)),f.sqrt(point(sourceMin))).min;
  const propagated=quotient(a.error,denominator);
  return node(f.sqrt(a.range),plus(propagated,round(f.sqrt(point(sourceMax)).max)));
}
function div(a,b){
  const sourceMin=f.sub(point(b.range.min),point(b.error)).min;
  const sourceMax=f.add(point(b.range.max),point(b.error)).max;
  if(!(b.range.min>=NORMAL&&sourceMin>=NORMAL&&sourceMax<=2**126))throw RangeError('Uncertain positive normal divisor');
  const propagated=plus(quotient(a.error,sourceMin),
    quotient(times(magnitude(a.range),b.error),f.mul(point(sourceMin),point(b.range.min)).min));
  const scale=quotient(plus(magnitude(a.range),a.error),sourceMin);
  return node(f.div(a.range,b.range),plus(propagated,round(scale)));
}

/** CPU operation-model candidate, not a universal compiler/GPU certificate.
 * Bounds GPU-vs-smooth-reference VALUE error, separately from segment variation.
 * t denotes an already computed F32 parameter within the outward segment.
 * Source node boundaries are retained; only dot3 reassociation and compatible
 * multiply-add fusion are modeled, not arbitrary distributive graph rewrites.
 * Same packed-input domain as boundRadialAltitude; no production registration.
 */
export function boundRadialAltitudeReferenceError(args){
  const unknown=reason=>Object.freeze({status:'unknown',reason,gpuCertified:false,runtimeAdmitted:false});
  try{
    const admitted=boundRadialAltitude(args);
    if(admitted.status!=='bounded')return unknown('unsupported-canonical-domain');
    const {cameraPosition,bodyCenter,bodyRadius,cameraHeight,origin,direction,t0,t1}=args;
    const camera=cameraPosition.map(constant),center=bodyCenter.map(constant),ro=origin.map(constant),rd=direction.map(constant);
    const t=input(f.interval(t0,t1)),r=constant(bodyRadius),h=constant(cameraHeight);
    const radial=camera.map((x,i)=>sub(x,center[i])),radialLength=root(dot(radial,radial,true));
    // Covers normalize's inverse-root/multiply form within the declared64-event model.
    const up=radial.map(x=>div(x,radialLength));
    const position=ro.map((x,i)=>add(x,mul(rd[i],t))),d=position.map((x,i)=>sub(x,camera[i]));
    const vertical=dot(d,up),tangent=d.map((x,i)=>sub(x,mul(up[i],vertical)));
    const camH=add(h,vertical),tt=dot(tangent,tangent,true);
    const numerator=add(mul(camH,add(mul(constant(2),r),camH)),tt);
    const denominator=add(root(add(square(add(r,camH)),tt)),r);
    const result=div(numerator,denominator);
    return Object.freeze({status:'bounded',referenceRange:result.range,errorUpperM:result.error,
      arithmeticModel:'rational-altitude-reference-error-64events-v1',
      parameterContract:'Actual F32 parameter within outward interval(t0,t1)',
      operationGraph:'Source nodes; dot3 reassociation and compatible multiply-add fusion only',
      gpuCertified:false,runtimeAdmitted:false});
  }catch(error){
    if(!(error instanceof RangeError))throw error;
    return unknown(error.message);
  }
}
