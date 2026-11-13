import {f32IntervalCoreWgsl} from './f32-interval-core.mjs';

export function createSolarUpperGridQueryWGSL({group=2}={}){
  if(!Number.isInteger(group)||group<0||group>3)throw RangeError('Solar upper query group');
  return f32IntervalCoreWgsl+`
struct SolarUpperFrame {
 rightLo:vec4f,rightHi:vec4f,upLo:vec4f,upHi:vec4f,sunLo:vec4f,sunHi:vec4f,
 originLo:vec4f,originHi:vec4f,grid:vec4f,extent:vec4u,
}
struct SolarUpperCell {upper:f32,state:u32,}
@group(${group}) @binding(0) var<uniform> solarUpperFrame:SolarUpperFrame;
@group(${group}) @binding(1) var<storage,read> solarUpperCells:array<SolarUpperCell>;
fn solarUpperProjection(p:vec3f,lo:vec3f,hi:vec3f)->vec2f {
 let x=airIvSub(airIvPoint(p.x),vec2f(solarUpperFrame.originLo.x,solarUpperFrame.originHi.x));
 let y=airIvSub(airIvPoint(p.y),vec2f(solarUpperFrame.originLo.y,solarUpperFrame.originHi.y));
 let z=airIvSub(airIvPoint(p.z),vec2f(solarUpperFrame.originLo.z,solarUpperFrame.originHi.z));
 return airIvAdd(airIvAdd(airIvMul(x,vec2f(lo.x,hi.x)),airIvMul(y,vec2f(lo.y,hi.y))),airIvMul(z,vec2f(lo.z,hi.z)));
}
fn solarUpperDefinitelyClear(p:vec3f)->bool {
 let f=solarUpperFrame;let dims=f.extent.xy;
 if(f.extent.w!=1u||any(dims==vec2u(0u))||any(dims>vec2u(4096u))
   ||dims.x*dims.y>1048576u||f.extent.z!=dims.x*dims.y||arrayLength(&solarUpperCells)!=f.extent.z
   ||!airIvFinite(f.grid.z)||f.grid.z<0.001||!airIvFinite(f.grid.x)||!airIvFinite(f.grid.y)||f.grid.w!=1000000.0) {return false;}
 for(var i=0u;i<3u;i++) {
   let local=airIvSub(airIvPoint(p[i]),vec2f(f.originLo[i],f.originHi[i]));
   if(!airIvValid(local)||local.x < -f.grid.w||local.y > f.grid.w) {return false;}
 }
 let x=solarUpperProjection(p,f.rightLo.xyz,f.rightHi.xyz);
 let y=solarUpperProjection(p,f.upLo.xyz,f.upHi.xyz);
 let depth=solarUpperProjection(p,f.sunLo.xyz,f.sunHi.xyz);
 let ix=airIvDiv(airIvSub(x,airIvPoint(f.grid.x)),airIvPoint(f.grid.z));
 let iy=airIvDiv(airIvSub(y,airIvPoint(f.grid.y)),airIvPoint(f.grid.z));
 if(!airIvValid(ix)||!airIvValid(iy)||!airIvValid(depth)) {return false;}
 let low=floor(vec2f(ix.x,iy.x));let high=floor(vec2f(ix.y,iy.y));
 if(any(low<vec2f(0.0))||any(high>=vec2f(dims))||any(high-low>vec2f(1.0))) {return false;}
 for(var dy=u32(low.y);dy<=u32(high.y);dy++) {for(var dx=u32(low.x);dx<=u32(high.x);dx++) {
   let cell=solarUpperCells[dy*dims.x+dx];
   if(cell.state==0u) {continue;}
   if(cell.state!=1u||!airIvEndpoint(cell.upper)||!(depth.x>cell.upper)) {return false;}
 }}
 return true;
}
`;
}
