import test from 'node:test';
import assert from 'node:assert/strict';
import {packPlanarOpticalFaces,PLANAR_OPTICAL_FACES} from '../engine/render/planar-optical-faces.mjs';
const face=()=>({center:[0,0,0],tangentX:[1,0,0],tangentY:[0,0,1],normal:[0,1,0],halfExtent:[20,40],normalBias:.01,positionTolerance:.001});
test('plane uniform is bounded3088B, owned, explicit and zero-padded',()=>{
  const input=face(),a=packPlanarOpticalFaces([input]),b=packPlanarOpticalFaces([input]);assert.equal(a.length,PLANAR_OPTICAL_FACES.bytes);assert.notEqual(a.buffer,b.buffer);
  assert.deepEqual([...new Uint32Array(a.buffer,0,4)],[1,0,0,0]);
  const f=new Float32Array(a.buffer);assert.deepEqual([...f.slice(4,20)],[...new Float32Array([0,0,0,20,1,0,0,40,0,0,1,.01,0,1,0,.001])]);
  assert.ok(a.subarray(80).every(v=>v===0));input.center[0]=100;assert.equal(f[4],0);
  assert.ok(packPlanarOpticalFaces([]).every(v=>v===0));assert.equal(new Uint32Array(packPlanarOpticalFaces(Array.from({length:48},face)).buffer)[0],48);
});
test('malformed, sparse, nonunit/nonorthogonal and unbounded geometry certificates reject',()=>{
  for(const value of[undefined,{},Array(1),Array.from({length:49},face)])assert.throws(()=>packPlanarOpticalFaces(value));
  for(const patch of[{center:[Infinity,0,0]},{center:[1e50,0,0]},{tangentX:[2,0,0]},{tangentY:[1,0,0]},
    {halfExtent:[0,1]},{halfExtent:[1,NaN]},{normalBias:1},{positionTolerance:0},{positionTolerance:.1}])
    assert.throws(()=>packPlanarOpticalFaces([{...face(),...patch}]));
});
