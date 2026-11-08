import test from 'node:test';
import assert from 'node:assert/strict';
import {createOpticalVarianceFilterWGSL} from '../shaders/webgpu/optical-variance-filter.mjs';
const code=createOpticalVarianceFilterWGSL();
test('variance filter uses fixed empirical RGB moments and sampled geometry distributions, not a sharp depth guide',()=>{
  assert.match(code,/count\*\(count-1.0\)/);assert.match(code,/1.0-dot\(guide.xyz,guide.xyz\)/);
  assert.match(code,/opticalCoverageSpread/);assert.match(code,/originalMean/);
  assert.doesNotMatch(code,/previous|history|focusDistance|reflectionColor/);
  assert.equal((code.match(/@compute/g)||[]).length,1);
});
test('absent samples do not enter reconstruction, count mismatch rejects neighbors and focus stays exact',()=>{
  assert.ok(code.indexOf('center.w<2.0')<code.indexOf('let incoming='));
  assert.match(code,/if\(other.w!=center.w\)\{continue;\}/);
  assert.match(code,/if\(support<1.0\)\{textureStore\(filtered,pixel,incoming\);return;\}/);
  assert.match(code,/incoming.w/);assert.match(code,/frame.step!=1u&&frame.step!=2u&&frame.step!=4u/);
  assert.match(code,/dot\(vec2f\(offset\),vec2f\(offset\)\)>support\*support/);
});
