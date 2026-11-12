import test from 'node:test';
import assert from 'node:assert/strict';
import {heightEnvelopeCoverWgsl} from '../shaders/webgpu/height-envelope-cover.mjs';
import {heightEnvelopeQueryWgsl} from '../shaders/webgpu/height-envelope-query.mjs';
import {buildHeightEnvelopeGpuPacket} from '../engine/world/height-envelope-gpu-packet.mjs';

// CPU mirror of the bounded node selection; the oracle below reads raw texels.
function cover(packet,rect){
  const f=new Float32Array(packet.buffer),[,,width,height,periodic,levels,table]=packet;
  const global=[f[8],f[9],0,0];
  if(rect.some(x=>!Number.isInteger(x)||Math.abs(x)>536870912)||rect[0]>=rect[2]||rect[1]>=rect[3])return global;
  const clamp=(x,n)=>Math.max(0,Math.min(n-1,x));
  const bottom=clamp(rect[1],height),top=clamp(rect[3]-1,height)+1;
  let ranges;
  if(!periodic)ranges=[[clamp(rect[0],width),clamp(rect[2]-1,width)+1]];
  else if(rect[2]-rect[0]>=width)ranges=[[0,width]];
  else{const left=((rect[0]%width)+width)%width,right=left+rect[2]-rect[0];ranges=[[left,Math.min(right,width)]];if(right>width)ranges.push([0,right-width]);}
  let lo=Infinity,hi=-Infinity,visits=0,maxMetadata=0;
  for(const [left,right]of ranges){
    let level=0;while(level<levels&&packet[table+level*4+3]<Math.max(right-left,top-bottom))level++;
    assert.ok(level<levels);maxMetadata=Math.max(maxMetadata,level+1);
    const [offset,nx,,span]=packet.slice(table+level*4,table+level*4+4);
    const x0=Math.floor(left/span),x1=Math.floor((right-1)/span),y0=Math.floor(bottom/span),y1=Math.floor((top-1)/span);
    assert.ok(x1-x0<=1&&y1-y0<=1);
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      const at=offset+(y*nx+x)*(level?2:1);let a=f[at],b=f[at+(level?1:0)];
      if(!level&&a!==0&&Math.abs(a)<2**-126){a=a<0?-(2**-126):0;b=b>0?2**-126:0;}
      lo=Math.min(lo,a);hi=Math.max(hi,b);visits++;
    }
  }
  assert.ok(maxMetadata<=14);return [lo,hi,2,visits];
}
function oracle(grid,rect){
  let lo=Infinity,hi=-Infinity;
  for(let y=rect[1];y<rect[3];y++)for(let x=rect[0];x<rect[2];x++){
    const xx=grid.periodicX?((x%grid.width)+grid.width)%grid.width:Math.max(0,Math.min(grid.width-1,x));
    const yy=Math.max(0,Math.min(grid.height-1,y)),v=grid.data[yy*grid.width+xx];lo=Math.min(lo,v);hi=Math.max(hi,v);
  }
  return [lo,hi];
}

test('export preserves existing query module byte-for-byte and uses separate cover status',()=>{
  assert.ok(heightEnvelopeCoverWgsl.startsWith(heightEnvelopeQueryWgsl));
  const added=heightEnvelopeCoverWgsl.slice(heightEnvelopeQueryWgsl.length);
  assert.match(added,/fn heightEnvelopeCover\(base:u32,rect:vec4i\)->vec4f/);
  assert.match(added,/return vec4f\(lo,hi,2.0,f32\(visits\)\)/);
  assert.doesNotMatch(added,/stack:|maxVisits|workgroup|@group/);
  assert.match(added,/levels>14u/);assert.match(added,/heightEnvelopeLeaf\(/);
});

test('random odd/edge/seam rectangles conservatively enclose raw texels with <=8 nodes',()=>{
  let seed=751;const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
  for(const [width,height]of [[1,1],[7,5],[19,11],[33,2],[2,17]])for(const periodicX of [false,true]){
    const grid={width,height,periodicX,data:Float32Array.from({length:width*height},()=>random(24001)-12000)};
    const packet=buildHeightEnvelopeGpuPacket(grid);
    const rects=[[-3,-4,2,3],[width-1,0,width+2,height],[-width*2,0,width*2,height],[0,0,width,height]];
    for(let i=0;i<150;i++){const x=random(width*3)-width,y=random(height*3)-height;
      rects.push([x,y,x+1+random(width*2),y+1+random(height*2)]);}
    for(const rect of rects){const actual=cover(packet,rect),expected=oracle(grid,rect);
      assert.equal(actual[2],2);assert.ok(actual[3]>=1&&actual[3]<=8);
      assert.ok(actual[0]<=expected[0]&&actual[1]>=expected[1],JSON.stringify({width,height,periodicX,rect,actual,expected}));}
  }
});

test('subnormal leaves widen and invalid signed rectangles return global fallback',()=>{
  const packet=buildHeightEnvelopeGpuPacket({data:new Float32Array([-(2**-140),2**-140]),width:2,height:1});
  assert.deepEqual(cover(packet,[0,0,1,1]),[-(2**-126),0,2,1]);
  assert.deepEqual(cover(packet,[1,0,2,1]),[0,2**-126,2,1]);
  for(const rect of [[0,0,0,1],[-536870913,0,1,1],[0,0,1,536870913]])
    assert.deepEqual(cover(packet,rect),[-(2**-126),2**-126,0,0]);
});

test('8192 axis maximum needs at most fourteen metadata levels',()=>{
  const packet=buildHeightEnvelopeGpuPacket({data:Float32Array.from({length:8192},(_,i)=>i-4096),width:8192,height:1,periodicX:true});
  assert.equal(packet[5],14);assert.deepEqual(cover(packet,[0,0,8192,1]),[-4096,4095,2,1]);
  assert.ok(cover(packet,[8190,0,8194,1])[3]<=8);
});
