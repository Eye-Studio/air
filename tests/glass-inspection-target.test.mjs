import test from 'node:test';
import assert from 'node:assert/strict';
import {glassInspectionTarget} from '../engine/game/glass-inspection-target.mjs';
test('bounded inspection targets preserve padded row sizes',()=>{
  assert.deepEqual(glassInspectionTarget(),{width:96,height:96,bytesPerRow:512,byteLength:49152});
  for(const value of [192,'384']){
    const target=glassInspectionTarget(value);
    assert.equal(target.width,Number(value));assert.equal(target.height,Number(value));
    assert.equal(target.bytesPerRow%256,0);assert.ok(target.bytesPerRow>=target.width*4);
    assert.equal(target.byteLength,target.bytesPerRow*target.height);assert.ok(Object.isFrozen(target));
  }
});
test('unbounded or malformed inspection allocations reject',()=>{
  for(const value of [0,1,-96,97,192.5,768,NaN,Infinity,'','384x384',{},[]])assert.throws(()=>glassInspectionTarget(value));
});
