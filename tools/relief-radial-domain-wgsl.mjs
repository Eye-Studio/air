// QA correlated radial operation-tree envelope. Reuses qaD interval arithmetic.
export const reliefRadialDomainWGSL = `
struct QaRadialFrame { cameraHeight: vec4f, bodyRadius: vec4f, }
@group(0) @binding(3) var<uniform> qaRadialFrame: QaRadialFrame;
fn qaRMag(a: vec2f) -> f32 { return max(abs(a.x),abs(a.y)); }
fn qaRSym(e: f32) -> vec2f { return vec2f(-e,e); }
fn qaRAdd(a: f32,b: f32) -> f32 { return qaDAdd(qaDScalar(a),qaDScalar(b)).y; }
fn qaRMul(a: f32,b: f32) -> f32 { return qaDMul(qaDScalar(a),qaDScalar(b)).y; }
fn qaRFlush(a: vec2f) -> f32 {
  let n=bitcast<f32>(0x00800000u);
  return select(0.0,n,(a.x<n && a.y>0.0)||(a.x<0.0 && a.y>-n));
}
fn qaRRound(a: vec2f) -> f32 { return qaRAdd(qaDSpacing(a),qaRFlush(a)); }
fn qaREAdd(a: vec2f,b: vec2f) -> f32 { return qaRAdd(qaRRound(qaDAdd(a,b)),qaRAdd(qaRFlush(a),qaRFlush(b))); }
fn qaRESub(a: vec2f,b: vec2f) -> f32 { return qaRAdd(qaRRound(qaDSub(a,b)),qaRAdd(qaRFlush(a),qaRFlush(b))); }
fn qaREMul(a: vec2f,b: vec2f) -> f32 {
  let fa=qaRFlush(a); let fb=qaRFlush(b);
  return qaRAdd(qaRRound(qaDMul(a,b)),qaRAdd(qaRMul(qaRMag(a),fb),qaRAdd(qaRMul(qaRMag(b),fa),qaRMul(fa,fb))));
}
fn qaREDot(a: array<vec2f,3>,b: array<vec2f,3>) -> f32 {
  var magnitude=0.0; var error=0.0;
  for (var i=0u;i<3u;i++) {
    magnitude=qaRAdd(magnitude,qaRMag(qaDMul(a[i],b[i])));
    error=qaRAdd(error,qaREMul(a[i],b[i]));
  }
  let first=qaRRound(qaRSym(magnitude));
  let second=qaRRound(qaRSym(qaRAdd(magnitude,first)));
  return qaRAdd(error,qaRAdd(first,second));
}
fn qaRSquare(a: vec2f) -> vec2f {
  let result=qaDMul(a,a);
  return vec2f(select(max(0.0,result.x),0.0,a.x<=0.0 && a.y>=0.0),result.y);
}
fn qaRQuad(a: f32,b: f32,c: f32,u: vec2f) -> vec2f {
  return qaDAdd(qaDMul(qaDAdd(qaDMul(qaDScalar(a),u),qaDScalar(b)),u),qaDScalar(c));
}
fn qaRCoreRange(A: vec2f,B: vec2f,C: vec2f) -> vec2f {
  let a=max(0.0,A.x); let b=B.x; let c=C.x;
  var lo=min(qaRQuad(a,b,c,vec2f(0.0)).x,qaRQuad(a,b,c,vec2f(1.0)).x);
  if (a>0.0 && b<0.0) {
    let vertex=qaDDiv(qaDScalar(-b),qaDMul(vec2f(2.0),qaDScalar(a)));
    let u=vec2f(max(0.0,vertex.x),min(1.0,vertex.y));
    if (u.x<=u.y) { lo=min(lo,qaRQuad(a,b,c,u).x); }
  }
  // The coefficient-wise upper polynomial is convex, so its maximum is at an endpoint.
  let hi=max(qaRQuad(A.y,B.y,C.y,vec2f(0.0)).y,qaRQuad(A.y,B.y,C.y,vec2f(1.0)).y);
  return qaDRange(vec2f(lo,hi));
}
fn qaRTransform(n: vec2f,R: vec2f,RR: vec2f) -> vec2f {
  return qaDDiv(n,qaDAdd(qaDSqrt(qaDAdd(RR,n)),R));
}
fn qaRadialDomain(sample: QaWorldInput,position: array<vec2f,3>) -> vec2f {
  let ch=qaRadialFrame.cameraHeight; let br=qaRadialFrame.bodyRadius;
  if (!qaDFinite(ch.x)||!qaDFinite(ch.y)||!qaDFinite(ch.z)||!qaDFinite(ch.w)
    ||!qaDFinite(br.x)||!qaDFinite(br.y)||!qaDFinite(br.z)||!qaDFinite(br.w)
    ||any(abs(ch.xyz)>vec3f(1e9))||abs(ch.w)>1e9||any(abs(br.xyz)>vec3f(1e9))
    ||br.w<=12000.0||br.w>1e9||br.w!=qaWorldFrame.words[0].w) { qaDValid=false; return vec2f(0.0); }
  let R=qaDScalar(br.w); let H=qaDScalar(ch.w);
  let camera=array<vec2f,3>(qaDScalar(ch.x),qaDScalar(ch.y),qaDScalar(ch.z));
  let offset=array<vec2f,3>(qaDSub(camera[0],qaDScalar(br.x)),qaDSub(camera[1],qaDScalar(br.y)),qaDSub(camera[2],qaDScalar(br.z)));
  let length=qaDSqrt(qaDDot(offset,offset));
  let up=array<vec2f,3>(qaDDiv(offset[0],length),qaDDiv(offset[1],length),qaDDiv(offset[2],length));
  var d: array<vec2f,3>;
  for (var i=0u;i<3u;i++) { d[i]=qaDSub(position[i],camera[i]); }
  let vertical=qaDDot(d,up); let ev=qaREDot(d,up);
  let h=qaDAdd(H,vertical); let eh=qaREAdd(H,vertical);
  var tangent: array<vec2f,3>; var et: array<f32,3>;
  for (var i=0u;i<3u;i++) {
    let product=qaDMul(up[i],vertical);
    tangent[i]=qaDSub(d[i],product);
    et[i]=qaRAdd(qaREMul(up[i],vertical),qaRESub(d[i],product));
  }
  let t=qaDRange(vec2f(sample.minimumT,sample.maximumT));
  var start: array<vec2f,3>; var travel: array<vec2f,3>;
  for (var i=0u;i<3u;i++) {
    let origin=qaDScalar(sample.origin[i]); let direction=qaDScalar(sample.direction[i]);
    let product=qaDMul(direction,t);
    // Error magnitude, never the width of the complete world-position box.
    let ep=qaRAdd(qaRRound(product),qaRAdd(qaREAdd(origin,product),qaRESub(position[i],camera[i])));
    start[i]=qaDAdd(qaDSub(qaDAdd(origin,qaDMul(direction,qaDScalar(sample.minimumT))),camera[i]),qaRSym(ep));
    travel[i]=qaDMul(direction,qaDSub(qaDScalar(sample.maximumT),qaDScalar(sample.minimumT)));
  }
  let v0=qaDAdd(qaDDot(start,up),qaRSym(ev)); let v1=qaDDot(travel,up);
  let h0=qaDAdd(qaDAdd(H,v0),qaRSym(eh));
  var tan0: array<vec2f,3>; var tan1: array<vec2f,3>;
  for (var i=0u;i<3u;i++) {
    tan0[i]=qaDAdd(qaDSub(start[i],qaDMul(up[i],v0)),qaRSym(et[i]));
    tan1[i]=qaDSub(travel[i],qaDMul(up[i],v1));
  }
  var A=qaRSquare(v1);
  var C=qaDMul(h0,qaDAdd(qaDMul(vec2f(2.0),R),h0));
  for (var i=0u;i<3u;i++) { A=qaDAdd(A,qaRSquare(tan1[i])); C=qaDAdd(C,qaRSquare(tan0[i])); }
  let B=qaDMul(vec2f(2.0),qaDAdd(qaDMul(qaDAdd(R,h0),v1),qaDDot(tan0,tan1)));
  let N=qaRCoreRange(A,B,C); let RR=qaDMul(R,R); let coreSquare=qaDAdd(RR,N);
  if (!qaDValid||coreSquare.x<=7.888609052210118e-31) { qaDValid=false; return vec2f(0.0); }
  let low=qaRTransform(qaDScalar(N.x),R,RR); let high=qaRTransform(qaDScalar(N.y),R,RR);
  let core=qaDRange(vec2f(low.x,high.y));
  let twiceR=qaDMul(vec2f(2.0),R); let twiceRPlusH=qaDAdd(twiceR,h);
  let tt=qaDDot(tangent,tangent); let ett=qaREDot(tangent,tangent);
  let numeratorError=qaDAdd(qaDMul(h,qaRSym(qaREAdd(twiceR,h))),
    qaRSym(qaRAdd(qaREMul(h,twiceRPlusH),qaRAdd(ett,qaREAdd(qaDMul(h,twiceRPlusH),tt)))));
  let rPlusH=qaDAdd(R,h); let ea=qaREAdd(R,h);
  let squareError=qaDAdd(qaDAdd(qaDMul(qaDMul(vec2f(2.0),qaDAdd(R,h)),qaRSym(ea)),vec2f(0.0,qaRMul(ea,ea))),
    qaRSym(qaRAdd(qaREMul(rPlusH,rPlusH),qaRAdd(ett,qaREAdd(qaDMul(rPlusH,rPlusH),tt)))));
  let perturbedSquare=qaDAdd(coreSquare,squareError);
  if (!qaDValid||perturbedSquare.x<=7.888609052210118e-31) { qaDValid=false; return vec2f(0.0); }
  let root=qaDSqrt(coreSquare); let perturbedRoot=qaDSqrt(perturbedSquare);
  let rootShift=qaDDiv(squareError,qaDAdd(root,perturbedRoot));
  let epsilon=1.1920928955078125e-7;
  let relativeSqrt=qaDDiv(qaDScalar(9.0*epsilon),qaDSub(vec2f(1.0),qaDScalar(4.0*epsilon))).y;
  let builtinError=qaRMul(qaRMag(perturbedRoot),relativeSqrt);
  let denominatorError=qaDAdd(rootShift,qaRSym(qaRAdd(builtinError,qaREAdd(qaDSqrt(perturbedSquare),R))));
  let denominator=qaDAdd(qaDAdd(root,R),denominatorError);
  let correction=qaDDiv(qaDSub(numeratorError,qaDMul(core,denominatorError)),denominator);
  let beforeDivision=qaDAdd(core,correction);
  let finalError=qaRAdd(qaRMul(5.0*epsilon,qaRMag(beforeDivision)),bitcast<f32>(0x01000000u));
  return qaDAdd(beforeDivision,qaRSym(finalError));
}
`;
