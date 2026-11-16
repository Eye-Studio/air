import * as f from './f64-reference-interval.mjs';
import {boundReferenceSmallAngle} from './reference-small-angle.mjs';
import {boundTriangleReferenceCoordinates} from './triangle-reference-coordinate-envelope.mjs';
import {assertPointPairReliefPacket} from '../terrain/relief-source-capability.mjs';

const p=x=>f.interval(x,x),zero=p(0),pairs=[[0,0],[0,1],[1,1]];
export const flags=Object.freeze({referenceOnly:true,sourceAuthenticityProven:false,currentGenerationProven:false,
  mathAtan2AgreementProven:false,wgslAgreementProven:false,gpuCertified:false,runtimeAdmitted:false,
  rootCertified:false,clearanceCertified:false,interpolationErrorCertified:false});
export const unknown=reason=>Object.freeze({status:'unknown',reason,...flags});
export const constant=x=>({v:p(x),g:[zero,zero],h:[zero,zero,zero]});
// Private 2D extension of reference-interval-jet's product/chain rules.
const add=(a,b)=>({v:f.add(a.v,b.v),g:a.g.map((x,i)=>f.add(x,b.g[i])),h:a.h.map((x,i)=>f.add(x,b.h[i]))});
const neg=a=>({v:f.mul(p(-1),a.v),g:a.g.map(x=>f.mul(p(-1),x)),h:a.h.map(x=>f.mul(p(-1),x))});
const sub=(a,b)=>add(a,neg(b));
const mul=(a,b)=>({v:f.mul(a.v,b.v),g:a.g.map((x,i)=>f.add(f.mul(x,b.v),f.mul(a.v,b.g[i]))),
  h:pairs.map(([i,j],k)=>f.add(f.add(f.mul(a.h[k],b.v),f.mul(a.v,b.h[k])),
    f.add(f.mul(a.g[i],b.g[j]),f.mul(a.g[j],b.g[i]))))});
const square=a=>{const r=mul(a,a);r.v=f.interval(a.v.min<=0&&a.v.max>=0?0:Math.max(0,r.v.min),r.v.max);return r;};
const chain=(a,value,first,second)=>({v:value,g:a.g.map(x=>f.mul(first,x)),
  h:pairs.map(([i,j],k)=>f.add(f.mul(first,a.h[k]),f.mul(second,f.mul(a.g[i],a.g[j]))))});
function reciprocal(a){
  const value=f.div(p(1),a.v),sq=square(a).v;
  return chain(a,value,f.div(p(-1),sq),f.div(p(2),f.mul(sq,a.v)));
}
const divide=(a,b)=>mul(a,reciprocal(b));
function root(a){
  const value=f.sqrt(a.v);
  if(!(value.min>0))throw RangeError('Positive real sqrt derivative domain required');
  return chain(a,value,f.div(p(1),f.mul(p(2),value)),f.div(p(-1),f.mul(p(4),f.mul(a.v,value))));
}
function angle(y,x){
  if(!(x.v.min>0))throw RangeError('Positive real angle denominator required');
  const q=divide(y,x),den=f.add(p(1),square(q).v);
  return chain(q,boundReferenceSmallAngle(q.v,p(1)),f.div(p(1),den),
    f.div(f.mul(p(-2),q.v),f.mul(den,den)));
}
const dot=(a,b)=>a.reduce((s,x,i)=>add(s,mul(x,b[i])),constant(0));
const normSquared=a=>a.reduce((s,x)=>add(s,square(x)),constant(0));
const mix=(a,b,t)=>add(a,mul(sub(b,a),t));
export const freezeJet=r=>Object.freeze({value:r.v,gradient:Object.freeze(r.g),
  hessian:Object.freeze({uu:r.h[0],uv:r.h[1],vv:r.h[2]})});

/** Exact-real reference only. No JS transcendental/WGSL error model.
 * Triangle parameters are P0+u(P1-P0)+v(P2-P0), u,v>=0,u+v<=1.
 * Values use the actual triangle AABB, NOT its parameter parallelogram.
 */
export function createActorTriangleReferenceKernel(packet){
  if(!(packet instanceof Float32Array)||packet.byteLength>64*1024*1024
    ||typeof SharedArrayBuffer!=='undefined'&&packet.buffer instanceof SharedArrayBuffer)
    throw TypeError('Bounded unshared Float32 packet required');
  const owned=new Float32Array(packet);assertPointPairReliefPacket(owned);
  const d=owned[15],frame=owned.slice(d+4,d+36),offset=owned[d+2],width=frame[7];
  function graph(position,args,cell,clip=false){
    const q=position.map((x,k)=>sub(x,constant(frame[k])));
    const axis=at=>[0,1,2].map(k=>constant(frame[at+k]));
    const x=dot(q,axis(4)),y=dot(q,axis(8)),z=add(constant(frame[3]),dot(q,axis(12)));
    const s=constant(frame[20]),c=constant(frame[21]),horizontal=sub(mul(c,z),mul(s,y));
    const correction=divide(square(x),add(root(add(square(horizontal),square(x))),horizontal));
    const cx=add(constant(frame[16]),mul(angle(x,horizontal),constant(frame[18])));
    const cy=add(constant(frame[17]),mul(angle(sub(y,mul(s,correction)),add(z,mul(c,correction))),constant(frame[19])));
    if(clip){
      // Domain restriction, NOT differentiation of a clamp. Derivatives retain
      // their whole-triangle enclosures on each one-sided cell domain.
      cx.v=f.interval(Math.max(cx.v.min,cell.x),Math.min(cx.v.max,cell.x+1));
      cy.v=f.interval(Math.max(cy.v.min,cell.y),Math.min(cy.v.max,cell.y+1));
    }
    const at=(dx,dy)=>constant(owned[offset+(cell.y+dy)*width+cell.x+dx]);
    const u=sub(cx,constant(cell.x)),v=sub(cy,constant(cell.y));
    const height=mix(mix(at(0,0),at(1,0),u),mix(at(0,1),at(1,1),u),v);
    const radial=args.cameraPosition.map((x,k)=>sub(constant(x),constant(args.bodyCenter[k])));
    const length=root(normSquared(radial)),up=radial.map(x=>divide(x,length));
    const delta=position.map((x,k)=>sub(x,constant(args.cameraPosition[k]))),vertical=dot(delta,up);
    const tangent=delta.map((x,k)=>sub(x,mul(up[k],vertical))),tt=normSquared(tangent);
    const h=add(constant(args.cameraHeight),vertical),radius=constant(args.bodyRadius);
    const altitude=divide(add(mul(h,add(mul(constant(2),radius),h)),tt),
      add(root(add(square(add(radius,h)),tt)),radius));
    return sub(altitude,height);
  }
  return Object.freeze({graph,
    admit:(args,options)=>boundTriangleReferenceCoordinates({...args,frame},options),
    position:(args,aabb)=>aabb.map((v,k)=>({v,g:[f.sub(p(args.vertices[1][k]),p(args.vertices[0][k])),
      f.sub(p(args.vertices[2][k]),p(args.vertices[0][k]))],h:[zero,zero,zero]}))});
}

export function snapshotTriangleInput(input){
  if(!input||typeof input!=='object'||Object.keys(input).some(k=>
    !['vertices','cameraPosition','bodyCenter','bodyRadius','cameraHeight'].includes(k)))return null;
  return {...input,vertices:Array.isArray(input.vertices)?input.vertices.map(v=>Array.isArray(v)?Array.from(v):v):input.vertices,
    cameraPosition:Array.isArray(input.cameraPosition)?Array.from(input.cameraPosition):input.cameraPosition,
    bodyCenter:Array.isArray(input.bodyCenter)?Array.from(input.bodyCenter):input.bodyCenter};
}
