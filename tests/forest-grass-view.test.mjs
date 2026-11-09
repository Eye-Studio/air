import test from 'node:test';
import assert from 'node:assert/strict';
import {selectForestGrassView as select} from '../engine/render/forest-grass-view.mjs';
const context={anchor:[1e15,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]],bounds:{min:[-120,-1,-120],max:[120,1,120]}};
const view={renderOrigin:{x:1e15,y:0,z:0},camPos:{x:.01,y:2,z:0},camForward:{x:0,y:0,z:1}};
const viewport={width:1920,height:1080};
test('grass view subtracts F64 origin before small offsets and derives horizontal FOV',()=>{
 let actual;const cover={select:x=>{actual=x;return x;}};select(cover,context,view,viewport,60);
 assert.deepEqual(actual.cameraLocal,[.01,2,0]);assert.deepEqual(actual.forwardLocal,[0,0,1]);
 assert.equal(actual.fovRadians,2*Math.atan(Math.tan(Math.PI/6)*1920/1080));
 const rotated={...context,axes:[[0,0,1],[0,1,0],[-1,0,0]]};select(cover,rotated,view,viewport,60);
 assert.deepEqual(actual.cameraLocal,[0,2,-.01]);assert.deepEqual(actual.forwardLocal,[1,0,0]);
});
test('far planetary views cull before tile loops or height queries',()=>{
 const cover={select:()=>assert.fail('far view must not enumerate tiles')};
 for(const offset of [[0,1e9,0],[1e15,2,0],[-1e15,2,0],[0,2,1e12]]){
  const [x,y,z]=offset;assert.equal(select(cover,context,{...view,camPos:{x,y,z}},viewport,60).instances,0);
 }
});
