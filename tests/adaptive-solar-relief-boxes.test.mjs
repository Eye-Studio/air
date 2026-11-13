import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAdaptiveSolarReliefBoxes as build} from '../engine/world/adaptive-solar-relief-boxes.mjs';
const axes=[[1,0,0],[0,1,0],[0,0,1]];
const producer={build({latitude,longitude}){return {nodesVisited:1,boxes:[{latitude,longitude,min:[longitude[0],latitude[0],0],max:[longitude[1],latitude[1],1],projectionAxes:axes}]};}};
test('adaptive refinement keeps entire domain under every cell budget',()=>{
  for(const maxCells of [1,4,16,64]){
    const r=build(producer,{latitude:[-1,1],longitude:[-1,1],receiverBounds:[[-.1,.1],[-.1,.1],[0,2]],maxCells});
    assert.ok(r.boxes.length<=maxCells);
    const area=r.boxes.reduce((s,b)=>s+(b.latitude[1]-b.latitude[0])*(b.longitude[1]-b.longitude[0]),0);
    assert.equal(area,4);
    for(let y=-10;y<=10;y++)for(let x=-10;x<=10;x++)assert.ok(r.boxes.some(b=>x/10>=b.longitude[0]&&x/10<=b.longitude[1]&&y/10>=b.latitude[0]&&y/10<=b.latitude[1]));
    assert.equal(r.gpuCertified,false);
  }
});
test('nonoverlapping and depth-excluded cells stay coarse; malformed limits reject',()=>{
  const input={latitude:[-1,1],longitude:[-1,1],receiverBounds:[[10,11],[10,11],[0,2]]};
  assert.equal(build(producer,input).boxes.length,1);
  assert.equal(build(producer,{...input,receiverBounds:[[-1,1],[-1,1],[2,3]]}).boxes.length,1);
  assert.throws(()=>build(producer,{...input,maxCells:5000}));
  assert.throws(()=>build(producer,{...input,receiverBounds:new Array(3)}));
});
