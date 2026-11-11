import test from 'node:test';
import assert from 'node:assert/strict';
import {explicitParentLatitudeSource,explicitParentLatitudeBounds} from '../shaders/webgpu/parent-explicit-latitude.mjs';
import {parentCoordinateBoundsWgsl} from '../shaders/webgpu/parent-coordinate-bounds.mjs';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const range=window.EngineWgslModuleSelector.functionRange;
test('explicit latitude transformation is strict, isolated and non-idempotent',()=>{
  const input='fn globalReliefLatLon(dir: vec3f) -> vec2f {\n  return vec2f(degrees(asin(clamp(dir.y, -1.0, 1.0))), degrees(atan2(dir.x, dir.z)));\n}';
  const output=explicitParentLatitudeSource(input,range);assert.ok(output.includes('latitude=atan2(y,sqrt(1.0-y*y))'));
  assert.ok(output.includes('else{latitude=asin(y);}'));assert.throws(()=>explicitParentLatitudeSource(output,range));
  assert.throws(()=>explicitParentLatitudeSource(input+input,range));
  const model=explicitParentLatitudeBounds(parentCoordinateBoundsWgsl,range);assert.ok(model.includes('return inherited;'));
  assert.throws(()=>explicitParentLatitudeBounds(model,range));
  const decoy='/* '+input+' */\n';assert.equal(explicitParentLatitudeSource(decoy+input,range),decoy+output);
  assert.throws(()=>explicitParentLatitudeSource(decoy,range));
  assert.throws(()=>explicitParentLatitudeSource(input.replace('dir.y,','dir.x,'),range));
});
test('real-number graph agrees in admitted domain without asserting F32 identity',()=>{
  for(let i=-990;i<=990;i++){
    const y=i/1000;assert.ok(Math.abs(Math.asin(y)-Math.atan2(y,Math.sqrt(1-y*y)))<1e-14);
  }
});
