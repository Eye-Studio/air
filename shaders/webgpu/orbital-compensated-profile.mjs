// Double-single arithmetic for a bounded local torus profile. This is not an
// f64 backend or a root solver; actual driver conformance must be tested.
export const orbitalCompensatedProfileWGSL=`
fn orbitalDSAddScalar(a:f32,b:f32)->vec2f {
  let s=a+b;
  if(a==0.0||b==0.0||s==0.0){return vec2f(s,0.0);}
  let ab=bitcast<u32>(a);let bb=bitcast<u32>(b);let sb=bitcast<u32>(s);
  // Gradual underflow is not portable in WGSL. Preserve the high result but
  // forfeit compensation when the hidden normal significand bit is absent.
  if(!orbitalDSNormal(ab)||!orbitalDSNormal(bb)||!orbitalDSNormal(sb)){return vec2f(s,0.0);}
  let ae=i32((ab>>23u)&255u)-127;let be=i32((bb>>23u)&255u)-127;
  let se=i32((sb>>23u)&255u)-127;
  if(ae-be>25){return vec2f(s,b);}
  if(be-ae>25){return vec2f(s,a);}
  let base=min(ae,min(be,se));
  let aa=orbitalDSAlignedMant(ab,u32(ae-base));
  let ba=orbitalDSAlignedMant(bb,u32(be-base));
  let sa=orbitalDSAlignedMant(sb^0x80000000u,u32(se-base));
  let error=orbitalDSIntAdd(orbitalDSIntAdd(aa,ba),sa);
  return vec2f(s,orbitalDSScale(bitcast<i32>(error.x),base-23));
}
fn orbitalDSNormal(bits:u32)->bool {
  let exponent=(bits>>23u)&255u;return exponent!=0u&&exponent!=255u;
}
fn orbitalDSIntAdd(a:vec2u,b:vec2u)->vec2u {
  let low=a.x+b.x;return vec2u(low,a.y+b.y+select(0u,1u,low<a.x));
}
fn orbitalDSAlignedMant(bits:u32,shift:u32)->vec2u {
  let mant=(bits&0x7fffffu)|0x800000u;
  let high=select(mant>>(32u-shift),0u,shift==0u);
  let value=vec2u(mant<<shift,high);
  if((bits&0x80000000u)==0u){return value;}
  let low=0u-value.x;return vec2u(low,~value.y+select(0u,1u,low==0u));
}
fn orbitalDSScale(value:i32,exponent:i32)->f32 {
  let first=bitcast<f32>(u32(max(exponent,-126)+127)<<23u);
  let second=bitcast<f32>(u32(min(exponent+126,0)+127)<<23u);
  return (f32(value)*first)*second;
}
fn orbitalDSProductScalar(a:f32,b:f32)->vec2f {
  let p=a*b;
  if(a==0.0||b==0.0){return vec2f(p,0.0);}
  // Recover the discarded 48-bit significand with integer operations. WGSL
  // fma is not required to provide the fused residual used by Dekker arithmetic.
  let ab=bitcast<u32>(a);let bb=bitcast<u32>(b);let pb=bitcast<u32>(p);
  if(!orbitalDSNormal(ab)||!orbitalDSNormal(bb)||!orbitalDSNormal(pb)){return vec2f(p,0.0);}
  let am=(ab&0x7fffffu)|0x800000u;let bm=(bb&0x7fffffu)|0x800000u;
  let pm=(pb&0x7fffffu)|0x800000u;
  let ae=i32((ab>>23u)&255u)-127;let be=i32((bb>>23u)&255u)-127;
  let pe=i32((pb>>23u)&255u)-127;
  let shift=u32(pe-ae-be+23);
  let cross=(am>>16u)*(bm&65535u)+(am&65535u)*(bm>>16u);
  let low=(am&65535u)*(bm&65535u)+(cross<<16u);
  // The exact difference from the rounded high product fits in a signed u32.
  let difference=bitcast<i32>(low-(pm<<shift));
  let sign=select(1.0,-1.0,((ab^bb)&0x80000000u)!=0u);
  let scale=ae+be-46;
  return vec2f(p,orbitalDSScale(difference,scale)*sign);
}
fn orbitalDSAdd(a:vec2f,b:vec2f)->vec2f {
  let s=orbitalDSAddScalar(a.x,b.x);
  return orbitalDSAddScalar(s.x,(s.y+a.y)+b.y);
}
fn orbitalDSMul(a:vec2f,b:vec2f)->vec2f {
  let p=orbitalDSProductScalar(a.x,b.x);
  return orbitalDSAddScalar(p.x,((p.y+a.x*b.y)+a.y*b.x)+a.y*b.y);
}
fn orbitalDSDiv(a:vec2f,b:vec2f)->vec2f {
  let q=a.x/b.x;
  let r=orbitalDSAdd(a,-orbitalDSMul(b,vec2f(q,0.0)));
  return orbitalDSAddScalar(q,(r.x+r.y)/b.x);
}
fn orbitalDSSqrt(a:vec2f)->vec2f {
  if(a.x==0.0&&a.y==0.0){return vec2f(0.0);}
  let q=sqrt(a.x);
  let r=orbitalDSAdd(a,-orbitalDSProductScalar(q,q));
  return orbitalDSAddScalar(q,(r.x+r.y)/(2.0*q));
}
// (radial offset, signed distance to tube surface, supported, reserved).
// Coordinates are stored local f32 values, not an uncertain ideal ray bundle.
fn orbitalCompensatedProfile(p:vec3f,major:f32,radius:f32)->vec4f {
  if(!(major>=10000.0&&major<=100000000.0&&radius>=8.0&&radius<=2048.0
      &&major>32.0*radius&&all(abs(p)<=vec3f(4096.0)))){return vec4f(0.0);}
  let x=vec2f(p.x,0.0);let y=vec2f(p.y,0.0);let z=vec2f(p.z,0.0);
  let m=vec2f(major,0.0);
  let mx=orbitalDSAdd(m,x);
  let zz=orbitalDSMul(z,z);
  let rho=orbitalDSSqrt(orbitalDSAdd(orbitalDSMul(mx,mx),zz));
  let numerator=orbitalDSAdd(orbitalDSMul(x,orbitalDSAdd(vec2f(2.0*major,0.0),x)),zz);
  let delta=orbitalDSDiv(numerator,orbitalDSAdd(rho,m));
  let profile=orbitalDSSqrt(orbitalDSAdd(orbitalDSMul(delta,delta),orbitalDSMul(y,y)));
  let residual=orbitalDSAdd(profile,vec2f(-radius,0.0));
  return vec4f(delta.x+delta.y,residual.x+residual.y,1.0,0.0);
}
`;
