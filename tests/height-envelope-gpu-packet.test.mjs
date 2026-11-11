import test from 'node:test';
import assert from 'node:assert/strict';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {buildHeightEnvelopeGpuPacket as pack} from '../engine/world/height-envelope-gpu-packet.mjs';

test('AHE1 packet uses relative word offsets, ceil-reduced odd levels and immutable copies',()=>{
  const data=new Float32Array(Array.from({length:35},(_,i)=>i-17));
  const args={data,width:7,height:5,periodicX:true},h=buildHeightEnvelope(args),p=pack(args),f=new Float32Array(p.buffer);
  assert.deepEqual([...p.slice(0,8)],[0x41484531,1,7,5,1,4,16,32]);
  assert.equal(p.length%4,0);assert.equal(p[10],p.length);assert.deepEqual([...f.slice(8,10)],[-17,17]);
  let expected=[7,5];
  for(let l=0;l<p[5];l++){
    const at=16+l*4,[offset,w,ht,span]=p.slice(at,at+4);assert.deepEqual([w,ht],expected);assert.equal(span,2**l);
    for(let y=0;y<ht;y++)for(let x=0;x<w;x++){
      const b=h.query({x0:x*span,y0:y*span,x1:Math.min((x+1)*span,7),y1:Math.min((y+1)*span,5)});
      const at=offset+(y*w+x)*(l===0?1:2);
      assert.deepEqual([f[at],f[at+(l===0?0:1)]],[b.min,b.max]);
    }
    expected=expected.map(v=>Math.ceil(v/2));
  }
  data.fill(999);p.fill(0);assert.equal(pack(args)[0],0x41484531);assert.deepEqual(h.global,{min:-17,max:17});
});

test('GPU endpoints enclose subnormal values and FTZ without changing normal extrema',()=>{
  const n=2**-126,data=new Float32Array([-(2**-140),2**-140]);
  const p=pack({data,width:2,height:1}),f=new Float32Array(p.buffer);assert.deepEqual([...f.slice(8,10)],[-n,n]);
  const o=p[16];assert.deepEqual([...f.slice(o,o+2)],[...data]);
});

test('GPU packet rejects malformed grids before allocation and retains a singleton root',()=>{
  for(const args of [{data:new Float32Array([NaN]),width:1,height:1},{data:new Float32Array(1),width:2,height:1},
    {data:new Float32Array(1),width:8193,height:1},{data:new Float32Array(1),width:1,height:1,periodicX:1}])assert.throws(()=>pack(args),RangeError);
  const p=pack({data:new Float32Array([-37]),width:1,height:1});assert.equal(p[5],1);
  assert.deepEqual([...new Float32Array(p.buffer).slice(8,10)],[-37,-37]);
});
