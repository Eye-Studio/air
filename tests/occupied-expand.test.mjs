import assert from 'node:assert/strict';
import test from 'node:test';
import {expansionCases,referenceExpansion} from './occupied-expand-fixture.mjs';
import {createOccupiedRayClipWGSL} from '../engine/water/occupied-ray-clip-source.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';

test('normal-range integer expansion equals the original step walk at all sampled bits',()=>{
  let fast=0,fallback=0;
  for(const [raw,steps] of expansionCases(50000)){
    const magnitude=raw&0x7fffffff;
    let actual;
    if(steps<=0x007fffff&&magnitude>=0x00800000+steps&&magnitude<=0x7f7fffff-steps){
      const negative=raw>>>31;actual=[(raw+(negative?steps:-steps))>>>0,(raw+(negative?-steps:steps))>>>0,1];fast++;
    }else{actual=referenceExpansion(raw,steps);fallback++;}
    assert.deepEqual(actual,referenceExpansion(raw,steps),`${raw.toString(16)} / ${steps}`);
  }
  assert.ok(fast>40000);assert.ok(fallback>100);
});

test('actual helper retains boundary fallback and bounds all bit arithmetic before fast expansion',()=>{
  const source=extractUniqueFunction(createOccupiedRayClipWGSL(),'occupiedClipExpand');
  assert.match(source,/steps<=0x007fffffu&&magnitude>=0x00800000u\+steps&&magnitude<=0x7f7fffffu-steps/);
  assert.match(source,/select\(raw-steps,raw\+steps,negative\)/);
  assert.match(source,/for\(var i=0u;i<steps;i\+\+\)/);
  assert.match(source,/occupiedClipStep\(lo,false\);hi=occupiedClipStep\(hi,true\)/);
});
