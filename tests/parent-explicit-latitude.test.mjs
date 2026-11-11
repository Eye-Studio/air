import test from 'node:test';
import assert from 'node:assert/strict';
import {explicitParentLatitudeSource,explicitParentLatitudeBounds} from '../shaders/webgpu/parent-explicit-latitude.mjs';
import {parentCoordinateBoundsWgsl} from '../shaders/webgpu/parent-coordinate-bounds.mjs';
test('explicit latitude transformation is strict, isolated and non-idempotent',()=>{
  const input='fn globalReliefLatLon(dir:vec3f)->vec2f { return vec2f(degrees(asin(clamp(dir.y, -1.0, 1.0))), degrees(atan2(dir.x, dir.z))); }';
  const output=explicitParentLatitudeSource(input);assert.ok(output.includes('latitude=atan2(y,sqrt(1.0-y*y))'));
  assert.ok(output.includes('else{latitude=asin(y);}'));assert.throws(()=>explicitParentLatitudeSource(output));
  assert.throws(()=>explicitParentLatitudeSource(input+input));
  const model=explicitParentLatitudeBounds(parentCoordinateBoundsWgsl);assert.ok(model.includes('return inherited;'));
  assert.throws(()=>explicitParentLatitudeBounds(model));
});
test('real-number graph agrees in admitted domain without asserting F32 identity',()=>{
  for(let i=-990;i<=990;i++){
    const y=i/1000;assert.ok(Math.abs(Math.asin(y)-Math.atan2(y,Math.sqrt(1-y*y)))<1e-14);
  }
});
