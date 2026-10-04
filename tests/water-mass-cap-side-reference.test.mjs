import test from 'node:test';
import assert from 'node:assert/strict';
import {createMassCapSideFixtures,massCapSideReference} from '../engine/water/mass-cap-side-reference.mjs';
test('point-side oracle distinguishes tangency, rim and closed floor membership',()=>{
  const fixtures=createMassCapSideFixtures();assert.equal(fixtures.length,67);
  const find=name=>fixtures.find(f=>f.name.startsWith(name)).expected;
  assert.equal(find('floor-along'),1);assert.equal(find('rim-along'),1);
  assert.equal(find('rim-tangent'),0);assert.equal(find('sphere-tangent'),0);
  assert.equal(find('sphere-in'),1);assert.equal(find('below-floor'),0);
  assert.equal(find('zero-direction'),-1);assert.equal(find('negative-radius'),-1);
  for(const f of fixtures)assert.equal(massCapSideReference(f.input),f.uncertain?f.mathematicalSide:f.expected);
  assert.equal(find('exact-nonaxis'),1);
  const rounded=fixtures.find(f=>f.name==='rounded-false-boundary');
  assert.equal(rounded.mathematicalSide,0);assert.equal(rounded.expected,-1);
  assert.equal(fixtures.find(f=>f.name==='ftz-offset-residual').mathematicalSide,0);
  assert.equal(fixtures.find(f=>f.name==='tiny-squared-residual').mathematicalSide,0);
  assert.equal(fixtures.find(f=>f.name==='tiny-negative-boundary-dot').mathematicalSide,1);
});
