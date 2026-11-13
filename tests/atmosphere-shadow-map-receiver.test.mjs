import test from 'node:test';
import assert from 'node:assert/strict';
import {packAtmosphereShadowMapReceiver as pack} from '../engine/render/atmosphere-shadow-map-receiver.mjs';
const identity=()=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
test('missing/incomplete/stale caster provenance disables map without consulting transforms',()=>{
  assert.equal(pack()[32],0);
  const geometryGeneration={},sunGeneration={};
  const coverage=Object.freeze({kind:'complete-sun-ray-casters',complete:true,geometryGeneration,sunGeneration});
  for(const args of [{coverage},{coverage,geometryGeneration:{},sunGeneration},
    {coverage,geometryGeneration,sunGeneration:{}},
    {coverage:Object.freeze({...coverage,complete:false}),geometryGeneration,sunGeneration}])assert.equal(pack(args)[32],0);
  assert.throws(()=>pack({coverage:{...coverage}}),/Frozen/);
});
test('current explicit complete provenance uses shared144B packet and private snapshot',()=>{
  const geometryGeneration={},sunGeneration={};
  const matrix=identity();
  const result=pack({geometryGeneration,sunGeneration,
    coverage:Object.freeze({kind:'complete-sun-ray-casters',complete:true,geometryGeneration,sunGeneration}),
    shadow:{matrix,enabled:true},anchor:[1e12,1e12,1e12],inputOrigin:[1e12+1,1e12+2,1e12+3],
    axes:[[1,0,0],[0,1,0],[0,0,1]],biasMeters:.02});
  assert.equal(result.byteLength,144);assert.equal(result[32],1);
  assert.deepEqual(Array.from(result.slice(28,31)),[1,2,3]);
  matrix.fill(0);assert.equal(result[0],1);
});
