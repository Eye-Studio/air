import test from 'node:test';
import assert from 'node:assert/strict';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {boundPointGridValues as bound} from '../engine/world/point-grid-value-envelope.mjs';

const coordinates = (x0, y0, x1 = x0, y1 = y0) => ({status:'bounded',x:{min:x0,max:x1},y:{min:y0,max:y1},
  texels:{x0:Math.floor(x0),y0:Math.floor(y0),x1:Math.floor(x1)+2,y1:Math.floor(y1)+2},gpuCertified:false});
function fixture(width=9,height=7) {
  const data=Float32Array.from({length:width*height},(_,i)=>Math.fround(Math.sin(i*1.2)*1000));
  return {data,grid:buildHeightEnvelope({data,width,height})};
}
const inside = (b,v) => assert.ok(b.min<=v&&v<=b.max,`${v} outside [${b.min},${b.max}]`);
const R=Math.fround;
function sample(data,w,h,x,y,blend) {
  if(x<0||y<0||x>w-1||y>h-1)return[0,0];
  const ax=Math.floor(x),ay=Math.floor(y),bx=Math.min(ax+1,w-1),by=Math.min(ay+1,h-1);
  const fx=R(x-ax),fy=R(y-ay),mix=(a,b,t)=>R(R(a*R(1-t))+R(b*t));
  const rowA=mix(data[ay*w+ax],data[ay*w+bx],fx),rowB=mix(data[by*w+ax],data[by*w+bx],fx);
  const smooth=(edge)=>{const t=Math.max(0,Math.min(1,R(edge/blend)));return R(R(t*t)*R(3-R(2*t)));};
  const wx=smooth(Math.min(x,R(w-1-x))),wy=smooth(Math.min(y,R(h-1-y)));
  return[mix(rowA,rowB,fy),R(wx*wy)];
}
let seed=0x92671;
function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;}

test('bilinear heights and smoothstep products enclose seeded simulated F32 samples',()=>{
  const {data,grid}=fixture();
  for(let n=0;n<200;n++) {
    const x0=R(random()*6),y0=R(random()*4),x1=R(Math.min(8,x0+random()*2)),y1=R(Math.min(6,y0+random()*2));
    const r=bound({grid,coordinates:coordinates(x0,y0,x1,y1),blendCells:2});
    assert.equal(r.status,'bounded');assert.equal(r.gpuCertified,false);assert.ok(r.nodesVisited>0);
    for(const x of [x0,R((x0+x1)/2),x1])for(const y of [y0,R((y0+y1)/2),y1]) {
      const [height,weight]=sample(data,9,7,x,y,2);inside(r.height,height);inside(r.weight,weight);
    }
    assert.equal(r.compositionAdmissible,r.weight.min>=0&&r.weight.max<=1);
  }
});

test('strictly outside is exact zero; boundary crossings and unknown coordinates never become empty',()=>{
  const {grid}=fixture();
  for(const c of [coordinates(-2,2,-1,3),coordinates(9,2,10,3),coordinates(2,-3,3,-1),coordinates(2,7,3,8)]) {
    assert.deepEqual(bound({grid,coordinates:c,blendCells:2}),{status:'bounded',height:{min:0,max:0},weight:{min:0,max:0},compositionAdmissible:true,nodesVisited:0,gpuCertified:false});
  }
  for(const c of [coordinates(-1,2,1,3),coordinates(7,2,9,3),coordinates(2,-1,3,1),coordinates(2,5,3,7),{status:'unknown',reason:'test'}]) {
    const r=bound({grid,coordinates:c,blendCells:2});assert.equal(r.status,'unknown');assert.equal(r.height,undefined);assert.equal(r.weight,undefined);
  }
  assert.equal(bound({grid,coordinates:coordinates(0,0),blendCells:2}).status,'bounded');
});

test('certified interior plateau is exact one, while transition overshoot is retained and inadmissible',()=>{
  const {grid}=fixture();
  const plateau=bound({grid,coordinates:coordinates(3,3),blendCells:2});
  assert.deepEqual(plateau.weight,{min:1,max:1});assert.equal(plateau.compositionAdmissible,true);
  const transition=bound({grid,coordinates:coordinates(1.9,3,2,3),blendCells:2});
  assert.equal(transition.status,'bounded');assert.ok(transition.weight.max>1);assert.equal(transition.compositionAdmissible,false);
});

test('texel tampering rejects coverage rather than querying a smaller or arbitrary rectangle',()=>{
  const {grid}=fixture();
  for(const key of ['x0','x1','y0','y1']) {
    const c=coordinates(2,2,3,3);c.texels[key]++;
    assert.equal(bound({grid,coordinates:c,blendCells:2}).status,'unknown');
  }
  const c=coordinates(2,2);delete c.texels;
  assert.equal(bound({grid,coordinates:c,blendCells:2}).status,'unknown');
});

test('physical-domain overflow, unsupported division and malformed metadata fail closed',()=>{
  const {grid}=fixture();
  for(const blendCells of [0,-1,.1,Infinity,NaN,4])assert.throws(()=>bound({grid,coordinates:coordinates(2,2),blendCells}),RangeError);
  for(const bad of [null,{...grid},Object.freeze({...grid,width:2}),Object.freeze({...grid,periodicX:true}),Object.freeze({...grid,global:{min:0,max:1}})])
    assert.throws(()=>bound({grid:bad,coordinates:coordinates(2,2),blendCells:1}),RangeError);
  assert.throws(()=>bound({grid,coordinates:{status:'bounded',x:{min:NaN,max:1},y:{min:0,max:1}},blendCells:2}),RangeError);
  for(const value of [13000,12000,-12000]) {
    const g=buildHeightEnvelope({data:new Float32Array(9).fill(value),width:3,height:3});
    assert.equal(bound({grid:g,coordinates:coordinates(1,1),blendCells:1}).status,'unknown');
  }
  assert.equal(bound({grid,coordinates:coordinates(1,1),blendCells:2**-149}).status,'unknown');
});

test('copied grid and frozen results cannot be altered by caller mutation or later queries',()=>{
  const {data,grid}=fixture(),c=coordinates(3,3),r=bound({grid,coordinates:c,blendCells:2});
  const snapshot=JSON.stringify(r);data.fill(9999);c.x.min=0;c.texels.x0=0;
  bound({grid,coordinates:coordinates(1,1),blendCells:2});
  assert.equal(JSON.stringify(r),snapshot);assert.ok(Object.isFrozen(r));assert.ok(Object.isFrozen(r.height));assert.ok(Object.isFrozen(r.weight));
  assert.throws(()=>{r.height.min=-9999;},TypeError);
});
