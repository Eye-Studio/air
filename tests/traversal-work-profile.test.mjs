import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeTriangleTraversal} from '../engine/water/traversal-work-profile.mjs';
const record=(fields={})=>({state:2,visits:8,tested:16,visitLimit:256,triangleLimit:2048,nodeBoxTests:6,triangleIntersections:2,...fields});
test('manual profile aggregates all records, keeping attempts separate from post-box intersections',()=>{
  const input=[record(),record({state:0,visits:256,tested:32,nodeBoxTests:250,triangleIntersections:0}),record({state:1,visits:0,tested:0,nodeBoxTests:0,triangleIntersections:0})];
  const p=summarizeTriangleTraversal(input,{instrumented:true});
  assert.deepEqual(p.states,{0:1,1:1,2:1});assert.equal(p.started,2);
  assert.equal(p.metrics.visits.total,264);assert.equal(p.metrics.tested.total,48);
  assert.equal(p.metrics.nodeBoxTests.total,256);assert.equal(p.metrics.triangleIntersections.total,2);
  assert.equal(p.metrics.tested.median,16);assert.equal(p.metrics.visits.p95,231.2);
  assert.deepEqual(p.reachedConfiguredLimit,{visits:1,tested:0});
  input[0].tested=0;assert.equal(p.metrics.tested.total,48);assert.ok(Object.isFrozen(p.metrics.tested));
});
test('ordinary records never reinterpret padding as counters; empty is explicit',()=>{
  const p=summarizeTriangleTraversal([record({nodeBoxTests:NaN,triangleIntersections:-1})]);
  assert.equal(p.instrumented,false);assert.equal(p.metrics.nodeBoxTests,undefined);
  const e=summarizeTriangleTraversal([],{instrumented:true});assert.equal(e.metrics.visits.count,0);assert.equal(e.metrics.visits.median,null);
});
test('malformed, nonfinite, fractional and impossible diagnostics reject, never clamp',()=>{
  for(const value of [NaN,Infinity,-1,.5,4097])assert.throws(()=>summarizeTriangleTraversal([record({visits:value})]),/record/);
  for(const fields of [{state:3},{tested:65537},{visitLimit:-1},{triangleLimit:65537}])assert.throws(()=>summarizeTriangleTraversal([record(fields)]),/record/);
  for(const fields of [{visitLimit:0},{triangleLimit:0},{visitLimit:7},{triangleLimit:15}])assert.throws(()=>summarizeTriangleTraversal([record(fields)]),/configured limits/);
  for(const fields of [{nodeBoxTests:9},{triangleIntersections:17},{nodeBoxTests:NaN}])assert.throws(()=>summarizeTriangleTraversal([record(fields)],{instrumented:true}),/counters/);
  assert.throws(()=>summarizeTriangleTraversal(null),/inputs/);assert.throws(()=>summarizeTriangleTraversal([],{instrumented:1}),/inputs/);
});
