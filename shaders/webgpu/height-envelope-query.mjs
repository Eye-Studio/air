/** OFF portable component. Host validates the immutable AHE1 packet; no RHI
 * registration. Coordinates are half-open integer TEXEL bounds, not positions.
 * z=1 means complete exact rectangle reduction (normal data); z=0 returns the
 * conservative global range. Caller still owns interpolation/coordinate errors.
 */
export const heightEnvelopeQueryWgsl = `
@group(0) @binding(0) var<storage,read> heightEnvelopes:array<u32>;
fn heightEnvelopeRange(base:u32,offset:u32)->vec2f {
  return vec2f(bitcast<f32>(heightEnvelopes[base+offset]),bitcast<f32>(heightEnvelopes[base+offset+1u]));
}
fn heightEnvelopeLeaf(base:u32,offset:u32)->vec2f {
  let bits=heightEnvelopes[base+offset];let magnitude=bits&0x7fffffffu;
  if(magnitude>0u&&magnitude<0x00800000u){
    if((bits&0x80000000u)!=0u){return vec2f(-1.1754943508222875e-38,0.0);}
    return vec2f(0.0,1.1754943508222875e-38);
  }
  return vec2f(bitcast<f32>(bits));
}
fn heightEnvelopeRect(base:u32,rect:vec4i,maxVisits:u32)->vec4f {
  let global=heightEnvelopeRange(base,8u);
  let width=heightEnvelopes[base+2u];let height=heightEnvelopes[base+3u];
  let levels=heightEnvelopes[base+5u];let table=heightEnvelopes[base+6u];
  if(any(rect<vec4i(-536870912))||any(rect>vec4i(536870912))||rect.x>=rect.z||rect.y>=rect.w||maxVisits==0u){
    return vec4f(global,0.0,0.0);
  }
  let bottom=u32(clamp(rect.y,0,i32(height)-1));
  let top=u32(clamp(rect.w-1,0,i32(height)-1))+1u;
  var ranges:array<vec2u,2>;var rangeCount=1u;
  if(heightEnvelopes[base+4u]==0u){
    ranges[0]=vec2u(u32(clamp(rect.x,0,i32(width)-1)),u32(clamp(rect.z-1,0,i32(width)-1))+1u);
  }else if(rect.z-rect.x>=i32(width)){
    ranges[0]=vec2u(0u,width);
  }else{
    let left=u32(((rect.x%i32(width))+i32(width))%i32(width));let right=left+u32(rect.z-rect.x);
    ranges[0]=vec2u(left,min(right,width));
    if(right>width){rangeCount=2u;ranges[1]=vec2u(0u,right-width);}
  }
  var lo=global.y;var hi=global.x;var visits=0u;
  for(var r=0u;r<rangeCount;r++){
    var stack:array<vec3u,64>;var count=1u;stack[0]=vec3u(levels-1u,0u,0u);
    loop{
      if(count==0u){break;}
      if(visits>=min(maxVisits,4096u)){return vec4f(global,0.0,f32(visits));}
      count--;let node=stack[count];visits++;
      let directory=base+table+node.x*4u;let span=heightEnvelopes[directory+3u];
      let start=node.yz*span;let end=min(start+vec2u(span),vec2u(width,height));
      if(end.x<=ranges[r].x||start.x>=ranges[r].y||end.y<=bottom||start.y>=top){continue;}
      if(ranges[r].x<=start.x&&end.x<=ranges[r].y&&bottom<=start.y&&end.y<=top){
        let index=node.z*heightEnvelopes[directory+1u]+node.y;
        var bound:vec2f;
        if(node.x==0u){bound=heightEnvelopeLeaf(base,heightEnvelopes[directory]+index);}
        else{bound=heightEnvelopeRange(base,heightEnvelopes[directory]+index*2u);}
        lo=min(lo,bound.x);hi=max(hi,bound.y);continue;
      }
      if(node.x==0u){return vec4f(global,0.0,f32(visits));}
      let childMeta=base+table+(node.x-1u)*4u;
      for(var dy=0u;dy<2u;dy++){for(var dx=0u;dx<2u;dx++){
        let x=node.y*2u+dx;let y=node.z*2u+dy;
        if(x<heightEnvelopes[childMeta+1u]&&y<heightEnvelopes[childMeta+2u]){
          if(count>=64u){return vec4f(global,0.0,f32(visits));}
          stack[count]=vec3u(node.x-1u,x,y);count++;
        }
      }}
    }
  }
  return vec4f(lo,hi,1.0,f32(visits));
}
`;
