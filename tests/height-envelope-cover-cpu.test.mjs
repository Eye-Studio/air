import test from 'node:test';
import assert from 'node:assert/strict';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';

// Independent direct scan of original source texels, never the pyramid/query.
function brute(data,width,height,periodicX,{x0,y0,x1,y1}) {
  let min=Infinity,max=-Infinity;
  for(let y=y0;y<y1;y++) for(let x=x0;x<x1;x++) {
    const col=periodicX?((x%width)+width)%width:Math.max(0,Math.min(width-1,x));
    const row=Math.max(0,Math.min(height-1,y)),value=data[row*width+col];
    min=Math.min(min,value);max=Math.max(max,value);
  }
  return {min,max};
}
function checkCover(envelope,data,rect) {
  const {width,height,periodicX}=envelope;
  const expected=brute(data,width,height,periodicX,rect);
  const cover=envelope.queryCover(Object.freeze({...rect}));
  assert.equal(cover.kind,'cover');assert.ok(Object.isFrozen(cover));
  assert.deepEqual(Object.keys(cover).sort(),['kind','max','min','nodesVisited']);
  assert.ok(Number.isFinite(cover.min)&&Number.isFinite(cover.max)&&cover.min<=cover.max);
  assert.ok(cover.min<=expected.min&&cover.max>=expected.max,
    `${width}x${height}/${periodicX} ${JSON.stringify(rect)}: ${JSON.stringify(cover)} excludes ${JSON.stringify(expected)}`);
  assert.ok(data.some(v=>v===cover.min)&&data.some(v=>v===cover.max),'Cover extrema must remain raw source F32 extrema');
  assert.ok(Number.isSafeInteger(cover.nodesVisited)&&cover.nodesVisited>=1&&cover.nodesVisited<=8);
  // Logical min/max payload accounting only; not measured memory traffic or FPS.
  assert.ok(cover.nodesVisited*2*Float32Array.BYTES_PER_ELEMENT<=64);
  return cover;
}

test('deterministic odd, rectangular and singleton grids conservatively cover an independent brute scan',()=>{
  let seed=0x52a7b91;
  const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
  for(const [width,height] of [[1,1],[1,11],[13,1],[3,5],[7,11],[17,9],[31,19],[16,16]]) {
    const data=Float32Array.from({length:width*height},()=>Math.fround((random(200001)-100000)/37));
    for(const periodicX of [false,true]) {
      const envelope=buildHeightEnvelope({data,width,height,periodicX});
      assert.equal(typeof envelope.queryCover,'function');
      for(let i=0;i<120;i++) {
        const x0=random(width*5)-2*width,y0=random(height*5)-2*height;
        checkCover(envelope,data,{x0,y0,x1:x0+1+random(width*3),y1:y0+1+random(height*3)});
      }
      const full=checkCover(envelope,data,{x0:0,y0:0,x1:width,y1:height});
      assert.equal(full.min,Math.min(...data));assert.equal(full.max,Math.max(...data));
      for(const [x,y] of [[0,0],[width-1,height-1],[Math.floor(width/2),Math.floor(height/2)]]) {
        checkCover(envelope,data,{x0:x,y0:y,x1:x+1,y1:y+1});
      }
    }
  }
});

test('periodic seams, negative coordinates, multiple wraps and exterior edge extension retain source extrema',()=>{
  const width=7,height=5,data=Float32Array.from({length:35},(_,i)=>i%7+(Math.floor(i/7)*100));
  const rectangles=[{x0:6,y0:1,x1:9,y1:3},{x0:-2,y0:0,x1:2,y1:1},
    {x0:-25,y0:-5,x1:25,y1:-1},{x0:1,y0:9,x1:5,y1:13},
    {x0:-9,y0:-8,x1:-2,y1:-1},{x0:12,y0:8,x1:16,y1:12},
    {x0:-8,y0:-3,x1:14,y1:9}];
  for(const periodicX of [false,true]) {
    const envelope=buildHeightEnvelope({data,width,height,periodicX});
    for(const rect of rectangles) checkCover(envelope,data,rect);
    const huge=envelope.queryCover({x0:Number.MIN_SAFE_INTEGER,y0:Number.MIN_SAFE_INTEGER,
      x1:Number.MAX_SAFE_INTEGER,y1:Number.MAX_SAFE_INTEGER});
    assert.equal(huge.min,Math.min(...data));assert.equal(huge.max,Math.max(...data));assert.ok(huge.nodesVisited<=8);
  }
});

test('raw finite F32 subnormals and extreme magnitudes are retained without interpolated or manufactured extrema',()=>{
  const tiny=2**-149,large=Math.fround(3.4028234663852886e38);
  const data=new Float32Array([-tiny,0,tiny,-large,large,1,-1,2,-2,3,-3,4,-4,5,-5]);
  for(const periodicX of [false,true]) {
    const envelope=buildHeightEnvelope({data,width:5,height:3,periodicX});
    checkCover(envelope,data,{x0:0,y0:0,x1:5,y1:3});
    for(let x=0;x<3;x++) checkCover(envelope,data,{x0:x,y0:0,x1:x+1,y1:1});
    for(const value of [-tiny,0,tiny,-large,large]) {
      const singleton=new Float32Array([value]);
      const one=buildHeightEnvelope({data:singleton,width:1,height:1,periodicX});
      const cover=checkCover(one,singleton,{x0:-2,y0:-2,x1:3,y1:3});
      assert.equal(cover.min,value);assert.equal(cover.max,value);
    }
  }
});

test('input mutation cannot change owned cover results; returned bounds and query API remain immutable',()=>{
  const data=Float32Array.from({length:35},(_,i)=>i-17),original=data.slice();
  const envelope=buildHeightEnvelope({data,width:7,height:5,periodicX:true});
  const rect={x0:5,y0:1,x1:9,y1:4};
  const exactBefore=envelope.query(rect),coverBefore=checkCover(envelope,original,rect);
  data.fill(9999);
  assert.deepEqual(envelope.queryCover(rect),coverBefore);
  assert.deepEqual(envelope.query(rect),exactBefore);
  assert.deepEqual(Object.keys(exactBefore).sort(),['max','min','nodesVisited']);
  assert.deepEqual({min:exactBefore.min,max:exactBefore.max},brute(original,7,5,true,rect));
  assert.ok(Object.isFrozen(envelope));assert.ok(!Object.values(envelope).some(ArrayBuffer.isView));
  assert.throws(()=>{coverBefore.min=-999;},TypeError);
  assert.throws(()=>{coverBefore.kind='exact';},TypeError);
  assert.throws(()=>{envelope.queryCover=()=>{};},TypeError);
});

test('malformed, empty, fractional and unsafe rectangles reject consistently without altering default query',()=>{
  const envelope=buildHeightEnvelope({data:new Float32Array([1,2,3,4,5,6]),width:3,height:2});
  const valid={x0:0,y0:0,x1:3,y1:2},before=envelope.query(valid);
  const bad=[undefined,null,{},[],{x0:0,y0:0,x1:0,y1:1},{x0:2,y0:0,x1:1,y1:1},
    {x0:0,y0:2,x1:1,y1:1},{x0:.5,y0:0,x1:1,y1:1},
    {x0:0,y0:0,x1:1,y1:NaN},{x0:0,y0:0,x1:Infinity,y1:1},
    {x0:0,y0:0,x1:2**53,y1:1},{x0:-(2**53),y0:0,x1:1,y1:1},
    {x0:'0',y0:0,x1:1,y1:1}];
  for(const rect of bad) {
    assert.throws(()=>envelope.query(rect));
    assert.throws(()=>envelope.queryCover(rect));
  }
  assert.deepEqual(envelope.query(valid),before);
});
