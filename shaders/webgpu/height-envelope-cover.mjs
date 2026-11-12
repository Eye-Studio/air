import {heightEnvelopeQueryWgsl} from './height-envelope-query.mjs';

/** OFF trusted immutable AHE1 cover, not exact reduction. z=2 cover, z=0 global.
 * w counts loaded nodes (<=8), not metadata reads (<=14). No traversal budget.
 */
export const heightEnvelopeCoverWgsl=heightEnvelopeQueryWgsl+`
fn heightEnvelopeCover(base:u32,rect:vec4i)->vec4f {
  let global=heightEnvelopeRange(base,8u);
  let width=heightEnvelopes[base+2u];let height=heightEnvelopes[base+3u];
  let levels=heightEnvelopes[base+5u];let table=heightEnvelopes[base+6u];
  if(width==0u||height==0u||width>8192u||height>8192u||levels==0u||levels>14u
      ||any(rect<vec4i(-536870912))||any(rect>vec4i(536870912))||rect.x>=rect.z||rect.y>=rect.w){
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
  var selected:array<vec4u,2>;var selectedLevel:array<u32,2>;var found:array<bool,2>;
  // One shared ascending metadata scan selects the smallest span for EACH range.
  for(var level=0u;level<levels;level++){
    let directory=base+table+level*4u;
    let span=heightEnvelopes[directory+3u];let nx=heightEnvelopes[directory+1u];let ny=heightEnvelopes[directory+2u];
    if(span!=(1u<<level)||nx!=(width+span-1u)/span||ny!=(height+span-1u)/span){return vec4f(global,0.0,0.0);}
    var complete=true;
    for(var r=0u;r<rangeCount;r++){
      if(!found[r]&&span>=max(ranges[r].y-ranges[r].x,top-bottom)){
        selected[r]=vec4u(heightEnvelopes[directory],nx,ny,span);selectedLevel[r]=level;found[r]=true;
      }
      complete=complete&&found[r];
    }
    if(complete){break;}
  }
  var lo=global.y;var hi=global.x;var visits=0u;
  for(var r=0u;r<rangeCount;r++){
    if(!found[r]){return vec4f(global,0.0,0.0);}
    let coverLevel=selected[r];let first=vec2u(ranges[r].x,bottom)/coverLevel.w;
    let last=vec2u(ranges[r].y-1u,top-1u)/coverLevel.w;
    if(any(last-first>vec2u(1u))||last.x>=coverLevel.y||last.y>=coverLevel.z){return vec4f(global,0.0,0.0);}
    for(var dy=0u;dy<2u;dy++){for(var dx=0u;dx<2u;dx++){
      let node=first+vec2u(dx,dy);if(node.x>last.x||node.y>last.y){continue;}
      let index=node.y*coverLevel.y+node.x;var bound:vec2f;
      if(selectedLevel[r]==0u){bound=heightEnvelopeLeaf(base,coverLevel.x+index);}
      else{bound=heightEnvelopeRange(base,coverLevel.x+index*2u);}
      lo=min(lo,bound.x);hi=max(hi,bound.y);visits++;
    }}
  }
  return vec4f(lo,hi,2.0,f32(visits));
}
`;
