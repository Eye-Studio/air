import test from 'node:test';
import assert from 'node:assert/strict';
import {buildHeightEnvelope, composeHeightEnvelope, outwardFloat32Interval} from '../engine/world/height-envelope.mjs';

function oracle(data, width, height, periodicX, rect) {
  let min = Infinity, max = -Infinity;
  for (let y = rect.y0; y < rect.y1; y++) for (let x = rect.x0; x < rect.x1; x++) {
    const cx = periodicX ? ((x % width) + width) % width : Math.max(0, Math.min(width - 1, x));
    const cy = Math.max(0, Math.min(height - 1, y)), h = data[cy * width + cx];
    min = Math.min(min, h); max = Math.max(max, h);
  }
  return {min, max};
}
const bounds = ({min, max}) => ({min, max});
let seed = 0x5eed1234;
function random(n) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; }

test('odd, rectangular and degenerate pyramids match a seeded brute texel oracle', () => {
  for (const [width, height] of [[1,1], [1,9], [13,1], [3,5], [7,11], [16,9], [32,32]]) {
    const data = Float32Array.from({length: width * height}, () => (random(20001) - 10000) / 13);
    for (const periodicX of [false, true]) {
      const envelope = buildHeightEnvelope({data, width, height, periodicX});
      for (let i = 0; i < 180; i++) {
        const x0 = random(width * 5) - width * 2, y0 = random(height * 5) - height * 2;
        const rect = {x0, y0, x1: x0 + 1 + random(width * 3), y1: y0 + 1 + random(height * 3)};
        assert.deepEqual(bounds(envelope.query(rect)), oracle(data, width, height, periodicX, rect));
      }
      assert.deepEqual(bounds(envelope.query({x0:0, y0:0, x1:width, y1:height})), envelope.global);
      assert.equal(envelope.query({x0:0, y0:0, x1:width, y1:height}).nodesVisited, 1);
    }
  }
});

test('seams, multiple wraps and both poles use explicit edge extension', () => {
  const data = new Float32Array([1,2,3,9, 11,12,13,19, 21,22,23,29]);
  const wrap = buildHeightEnvelope({data, width:4, height:3, periodicX:true});
  assert.deepEqual(bounds(wrap.query({x0:3,y0:0,x1:5,y1:1})), {min:1,max:9});
  assert.deepEqual(bounds(wrap.query({x0:-1,y0:0,x1:1,y1:1})), {min:1,max:9});
  assert.deepEqual(bounds(wrap.query({x0:-100,y0:-9,x1:100,y1:-2})), {min:1,max:9});
  assert.deepEqual(bounds(wrap.query({x0:0,y0:8,x1:4,y1:15})), {min:21,max:29});
  const clamp = buildHeightEnvelope({data,width:4,height:3});
  assert.deepEqual(bounds(clamp.query({x0:-7,y0:-8,x1:-2,y1:-1})), {min:1,max:1});
  assert.deepEqual(bounds(clamp.query({x0:7,y0:8,x1:9,y1:10})), {min:29,max:29});
  assert.deepEqual(bounds(wrap.query({x0:Number.MIN_SAFE_INTEGER,y0:0,x1:Number.MAX_SAFE_INTEGER,y1:3})), wrap.global);
});

test('bilinear caller includes border neighbors explicitly, including wrap and clamp', () => {
  const data = new Float32Array([1,2,3,100, 4,5,6,200]);
  for (const periodicX of [false,true]) {
    const e = buildHeightEnvelope({data,width:4,height:2,periodicX});
    // Samples with floor x=2 and floor y=0 need x=3 and y=1 too.
    assert.deepEqual(bounds(e.query({x0:2,y0:0,x1:4,y1:2})), {min:3,max:200});
    assert.deepEqual(bounds(e.query({x0:3,y0:1,x1:5,y1:3})), periodicX ? {min:4,max:200} : {min:200,max:200});
  }
});

test('covered nodes answer full/large aligned rectangles without scanning texels', () => {
  const width=1024,height=1024,data=new Float32Array(width*height);
  data[0]=-7;data[data.length-1]=99;
  const e=buildHeightEnvelope({data,width,height});
  assert.deepEqual(e.query({x0:0,y0:0,x1:width,y1:height}), {min:-7,max:99,nodesVisited:1});
  const quadrant=e.query({x0:0,y0:0,x1:512,y1:512});
  assert.deepEqual(bounds(quadrant),{min:-7,max:0});assert.equal(quadrant.nodesVisited,5);
  assert.ok(e.query({x0:17,y0:19,x1:18,y1:20}).nodesVisited<=1+4*10);
});

test('input is copied and no mutable arrays or bound objects escape', () => {
  const data=new Float32Array([1,2,3,4]),e=buildHeightEnvelope({data,width:2,height:2});
  data.fill(900);
  assert.deepEqual(e.global,{min:1,max:4});
  assert.deepEqual(bounds(e.query({x0:0,y0:0,x1:1,y1:1})),{min:1,max:1});
  assert.ok(Object.isFrozen(e));assert.ok(Object.isFrozen(e.global));
  const result=e.query({x0:0,y0:0,x1:2,y1:2});assert.ok(Object.isFrozen(result));
  assert.throws(()=>{e.global.min=-100;},TypeError);assert.throws(()=>{result.max=100;},TypeError);
  assert.ok(!Object.values(e).some(ArrayBuffer.isView));
});

test('invalid grids, nonfinite texels and empty/fractional/unsafe rectangles reject', () => {
  for(const options of [{}, {data:[1],width:1,height:1}, {data:new Float32Array(2),width:1,height:1},
    {data:new Float32Array([NaN]),width:1,height:1}, {data:new Float32Array([Infinity]),width:1,height:1},
    {data:new Float32Array(0),width:0,height:1}, {data:new Float32Array(1),width:1,height:1,periodicX:1}])
    assert.throws(()=>buildHeightEnvelope(options),RangeError);
  const e=buildHeightEnvelope({data:new Float32Array([1]),width:1,height:1});
  for(const rect of [{}, {x0:0,y0:0,x1:0,y1:1}, {x0:2,y0:0,x1:1,y1:1},
    {x0:.5,y0:0,x1:1,y1:1}, {x0:0,y0:0,x1:1,y1:Infinity}, {x0:0,y0:0,x1:2**53,y1:1}])
    assert.throws(()=>e.query(rect),RangeError);
});

test('composition includes A+C-P and cannot use convex extrema', () => {
  assert.deepEqual(composeHeightEnvelope({min:0,max:0},{min:10,max:10},{min:20,max:20}),{min:0,max:30});
  assert.deepEqual(composeHeightEnvelope({min:100,max:100},{min:0,max:0},{min:0,max:0}),{min:-100,max:100});
  assert.deepEqual(composeHeightEnvelope({min:-4,max:8},{min:2,max:3},{min:-7,max:5}),{min:-13,max:12});
  assert.ok(Object.isFrozen(composeHeightEnvelope({min:0,max:1},{min:0,max:1},{min:0,max:1})));
});

test('composed outward F32 bounds enclose seeded corners and interior weights', () => {
  for(let i=0;i<500;i++) {
    const intervals=Array.from({length:3},()=>{const a=Math.fround((random(20000)-10000)/7),b=Math.fround((random(20000)-10000)/9);return{min:Math.min(a,b),max:Math.max(a,b)};});
    const result=composeHeightEnvelope(...intervals);
    assert.equal(Math.fround(result.min),result.min);assert.equal(Math.fround(result.max),result.max);
    for(const p of Object.values(intervals[0])) for(const a of Object.values(intervals[1])) for(const c of Object.values(intervals[2]))
      for(const alpha of [0,.25,1]) for(const beta of [0,.75,1]) {
        const h=p+alpha*(a-p)+beta*(c-p);assert.ok(result.min<=h&&h<=result.max);
      }
  }
});

test('outward rounding handles either inward direction, subnormals, signs and overflow', () => {
  const point=n=>({min:n,max:n});
  const up=composeHeightEnvelope(point(0),point(1),point(2**-24));
  assert.equal(up.max,1+2**-23);assert.equal(up.min,0);
  const down=composeHeightEnvelope(point(0),point(-1),point(-(2**-24)));
  assert.equal(down.min,-1-2**-23);assert.equal(down.max,0);
  const sub=composeHeightEnvelope(point(0),point(2**-150),point(0));
  assert.equal(sub.max,2**-149);
  const negativeSub=composeHeightEnvelope(point(0),point(-(2**-150)),point(0));
  assert.equal(negativeSub.min,-(2**-149));
  const largest=Math.fround(3.4028234663852886e38);
  assert.throws(()=>composeHeightEnvelope(point(-largest),point(largest),point(largest)),/overflow/);
  for(const bad of [null,{min:NaN,max:1},{min:1,max:0},{min:0,max:Infinity}])
    assert.throws(()=>composeHeightEnvelope(bad,point(0),point(0)),RangeError);
});

test('shared outward interval helper validates and rounds only inward endpoints', () => {
  assert.deepEqual(outwardFloat32Interval(-1-2**-24,1+2**-24),{min:-1-2**-23,max:1+2**-23});
  assert.deepEqual(outwardFloat32Interval(1-2**-25,1),{min:1-2**-24,max:1});
  assert.deepEqual(outwardFloat32Interval(-(2**-150),2**-150),{min:-(2**-149),max:2**-149});
  assert.deepEqual(outwardFloat32Interval(-7,19),{min:-7,max:19});
  assert.ok(Object.isFrozen(outwardFloat32Interval(0,1)));
  for(const pair of [[NaN,1],[0,Infinity],[2,1],[-1e40,1],[0,1e40]])
    assert.throws(()=>outwardFloat32Interval(...pair),RangeError);
});

test('fixed zero/one weights cancel inactive heights without subtractive loss', () => {
  const p={min:-1e30,max:1e30},a={min:1,max:2},c={min:3,max:4};
  assert.deepEqual(composeHeightEnvelope(p,a,c,{actorWeight:[1,1],cameraFactor:[0,0]}),a);
  assert.deepEqual(composeHeightEnvelope(p,a,c,{actorWeight:[0,0],cameraFactor:[1,1]}),c);
  assert.deepEqual(composeHeightEnvelope({min:-7,max:8},a,c,{actorWeight:[0,0],cameraFactor:[0,0]}),{min:-7,max:8});
  const point=n=>({min:n,max:n});
  assert.deepEqual(composeHeightEnvelope(point(1),point(1e30),point(-1e30),{actorWeight:[1,1],cameraFactor:[1,1]}),point(-1));
  assert.deepEqual(composeHeightEnvelope(point(1e30),point(1e30),point(1),{actorWeight:[1,1],cameraFactor:[1,1]}),point(1));
});

test('tight weight intervals enclose all corner and interior combinations without widening to full weights', () => {
  const p={min:0,max:0},a={min:8,max:8},c={min:16,max:16};
  assert.deepEqual(composeHeightEnvelope(p,a,c,{actorWeight:[.25,.5],cameraFactor:[.125,.25]}),{min:4,max:8});
  for(let i=0;i<200;i++) {
    const ranges=Array.from({length:3},()=>{const min=random(100)-50;return{min,max:min+random(50)};});
    const weights=Array.from({length:2},()=>{const x=random(9)/8,y=random(9)/8;return[Math.min(x,y),Math.max(x,y)];});
    const result=composeHeightEnvelope(...ranges,{actorWeight:weights[0],cameraFactor:weights[1]});
    for(const pv of Object.values(ranges[0])) for(const av of Object.values(ranges[1])) for(const cv of Object.values(ranges[2]))
      for(const alpha of [...weights[0],(weights[0][0]+weights[0][1])/2])
        for(const beta of [...weights[1],(weights[1][0]+weights[1][1])/2]) {
          const h=pv+alpha*(av-pv)+beta*(cv-pv);assert.ok(result.min<=h&&h<=result.max);
        }
  }
  for(const key of ['actorWeight','cameraFactor']) for(const invalid of [null,0,[],[0],[0,1,1],[-.1,1],[0,1.1],[1,0],[NaN,1],[0,Infinity]])
    assert.throws(()=>composeHeightEnvelope(p,a,c,{[key]:invalid}),RangeError);
});
