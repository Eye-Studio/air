import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSolarBoxUpperGrid as build,solarProjectionAxes} from '../engine/world/solar-box-upper-grid.mjs';
const options=()=>({boxes:[{min:[-1,-1,-1],max:[1,1,1]}],sunDirection:[0,0,1],width:16,height:16,cellSize:1,minX:-8,minY:-8});
test('upper grid only certifies clearance above supplied occluders',()=>{
  const g=build(options());assert.equal(g.query([0,0,2]).status,'clear-for-supplied-boxes');
  assert.equal(g.query([0,0,-2]).status,'unknown');assert.equal(g.query([0,0,1]).status,'unknown');
  assert.equal(g.query([100,0,2]).status,'unknown');assert.equal(g.sourceCoverageCertified,false);assert.equal(g.gpuCertified,false);
});
test('randomized axis-aligned rays never receive clearance through their boxes',()=>{
  let seed=1;const random=()=>((seed=(1664525*seed+1013904223)>>>0)/2**32);
  for(let trial=0;trial<100;trial++){
    const min=[random()*8-4,random()*8-4,random()*8-4],max=min.map(v=>v+random()*3+.01);
    const opts=options();opts.boxes=[{min,max}];const g=build(opts);
    for(let i=0;i<20;i++){
      const p=[min[0]+random()*(max[0]-min[0]),min[1]+random()*(max[1]-min[1]),min[2]-random()*10];
      assert.notEqual(g.query(p).status,'clear-for-supplied-boxes');
    }
  }
});
test('input mutation cannot change published grid, and allocation/work budgets reject',()=>{
  const o=options(),g=build(o);o.boxes[0].max[2]=100;o.origin=[100,0,0];
  assert.equal(g.query([0,0,2]).status,'clear-for-supplied-boxes');
  assert.throws(()=>build({...options(),maxCells:4}));assert.throws(()=>build({...options(),maxVisits:1}));
  assert.throws(()=>build({...options(),sunDirection:[0,0,0]}));
  assert.throws(()=>build({...options(),boxes:[{min:[1,0,0],max:[0,0,0]}]}));
  assert.throws(()=>build({...options(),origin:[-1e308,0,0],boxes:[{min:[1e308,0,0],max:[1e308,0,0]}]}));
  assert.throws(()=>g.query(new Array(3)));assert.throws(()=>build({...options(),sunDirection:new Array(3)}));
  assert.equal(g.query([0,0,1e10]).status,'unknown');
});

test('rotated rays through translated supplied boxes never certify clear',()=>{
  for(let i=1;i<=100;i++){
    const v=[Math.sin(i),Math.cos(i*.7),Math.sin(i*.3)],n=Math.hypot(...v),sun=v.map(x=>x/n);
    const origin=[6371000,2000000,-3000000],min=origin.map(x=>x-1),max=origin.map(x=>x+1);
    const g=build({...options(),sunDirection:sun,origin,boxes:[{min,max}]});
    assert.notEqual(g.query(origin.map((x,k)=>x-sun[k]*10)).status,'clear-for-supplied-boxes');
    assert.equal(g.query(origin.map((x,k)=>x+sun[k]*10)).status,'clear-for-supplied-boxes');
  }
});

test('projected boxes require exact matching solar axes',()=>{
  const o=options(),projectionAxes=solarProjectionAxes(o.sunDirection);
  const box={min:[-1,-1,-1],max:[1,1,1],projectionAxes,projectionOrigin:[0,0,0]};
  const g=build({...o,boxes:[box]});assert.equal(g.query([0,0,2]).status,'clear-for-supplied-boxes');
  assert.notEqual(g.query([0,0,-2]).status,'clear-for-supplied-boxes');
  assert.throws(()=>build({...o,boxes:[{...box,projectionAxes:solarProjectionAxes([1,0,0])}]}));
  assert.throws(()=>build({...o,boxes:[{...box,projectionOrigin:[0,0,100]}],origin:[0,0,100]}),/coordinate origin/);
  const translated={...box,min:[-1,-1,99],max:[1,1,101],projectionOrigin:[0,0,100]};
  const translatedGrid=build({...o,boxes:[translated],coordinateOrigin:[0,0,100],origin:[0,0,100]});
  assert.equal(translatedGrid.query([0,0,50]).status,'unknown');
  const diagonal=[1,1,0],diagonalAxes=solarProjectionAxes(diagonal),depth=diagonalAxes[2][0]*800000+diagonalAxes[2][1]*800000;
  const shifted=build({...o,sunDirection:diagonal,origin:[800000,800000,0],boxes:[{
    min:[-1,-1,depth-1],max:[1,1,depth+1],projectionAxes:diagonalAxes,projectionOrigin:[0,0,0]}]});
  assert.equal(shifted.query([800000,800000,0]).status,'unknown');
  assert.equal(shifted.query([800000+diagonalAxes[2][0]*10,800000+diagonalAxes[2][1]*10,0]).status,'clear-for-supplied-boxes');
});
