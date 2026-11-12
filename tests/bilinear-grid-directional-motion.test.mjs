import test from 'node:test';
import assert from 'node:assert/strict';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {boundBilinearGridDirectionalMotion as bound} from '../engine/world/bilinear-grid-directional-motion.mjs';
const p=x=>({min:x,max:x});
test('directional subcell rates enclose independent bilinear controls',()=>{
  const grid=buildHeightEnvelope({data:new Float32Array([0,2,3,9]),width:2,height:2});
  const r=bound({grid,x:{min:.2,max:.21},y:{min:.3,max:.31},xSpeed:p(2),ySpeed:p(-1)});
  assert.equal(r.status,'bounded');
  for(let i=0;i<=100;i++){
    const x=.2+i*.0001,y=.3+i*.0001,v=(2+4*y)*2-(3+4*x);
    assert.ok(r.speed.min<=v&&v<=r.speed.max);
    const value=2*x+3*y+4*x*y;
    assert.ok(r.value.min<=value&&value<=r.value.max);
  }
  assert.ok(r.speed.max-r.speed.min<.13);
});
test('cell budgets and invalid fractional domains cannot silently omit cells',()=>{
  const grid=buildHeightEnvelope({data:new Float32Array(9),width:3,height:3});
  assert.equal(bound({grid,x:{min:0,max:2},y:{min:0,max:2},xSpeed:p(1),ySpeed:p(1),maxCells:1}).status,'unknown');
  assert.throws(()=>bound({grid,x:{min:1,max:0},y:p(0),xSpeed:p(1),ySpeed:p(1)}),RangeError);
});
test('multiple cells and signed velocity intervals enclose independent directional controls',()=>{
  const data=new Float32Array([0,2,-1,3,9,4,2,-3,8]);
  const grid=buildHeightEnvelope({data,width:3,height:3});
  const r=bound({grid,x:{min:.2,max:1.8},y:{min:.1,max:1.9},
    xSpeed:{min:-.3,max:.5},ySpeed:{min:-.4,max:.2}});
  assert.equal(r.status,'bounded');assert.equal(r.cells,4);
  for(let i=0;i<=20;i++)for(let j=0;j<=20;j++)for(const vx of [-.3,.1,.5])for(const vy of [-.4,-.1,.2]){
    const x=.2+1.6*i/20,y=.1+1.8*j/20,cx=Math.floor(x),cy=Math.floor(y),u=x-cx,v=y-cy;
    const a=data[cy*3+cx],b=data[cy*3+cx+1],c=data[(cy+1)*3+cx],d=data[(cy+1)*3+cx+1];
    const rate=((b-a)*(1-v)+(d-c)*v)*vx+((c-a)*(1-u)+(d-b)*u)*vy;
    assert.ok(r.speed.min<=rate&&rate<=r.speed.max);
    const value=(a*(1-u)+b*u)*(1-v)+(c*(1-u)+d*u)*v;
    assert.ok(r.value.min<=value&&value<=r.value.max);
  }
});
test('periodic seam and clamped exterior preserve unwrapped cell policy',()=>{
  const data=new Float32Array([1,4,1,4]);
  const periodic=buildHeightEnvelope({data,width:2,height:2,periodicX:true});
  const r=bound({grid:periodic,x:{min:1,max:1.5},y:p(.5),xSpeed:p(1),ySpeed:p(0)});
  assert.ok(r.speed.min<=-3&&r.speed.max>=-3);
  const clamped=buildHeightEnvelope({data,width:2,height:2});
  const exterior=bound({grid:clamped,x:{min:2,max:2.5},y:p(.5),xSpeed:p(1),ySpeed:p(0)});
  assert.ok(exterior.speed.min<=0&&exterior.speed.max>=0);
  assert.ok(exterior.speed.max-exterior.speed.min<1e-12);
});
