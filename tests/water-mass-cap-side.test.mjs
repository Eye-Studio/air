import test from 'node:test';
import assert from 'node:assert/strict';
import {createMassCapSideWGSL} from '../engine/water/mass-cap-side-source.mjs';
test('point-side helper is pure and requires exact sphere/tangency certificates',()=>{
  const source=createMassCapSideWGSL();
  assert.match(source,/fn massCapPointSide\(/);
  assert.match(source,/massCapSideExactOffset\(p,center\)/);
  assert.match(source,/exactSquared.y!=1.0/);
  assert.match(source,/exactDot.y!=1.0/);
  assert.match(source,/direction.y>=0.0/);
  assert.doesNotMatch(source,/massCapRayInterval|@binding|var<storage/);
});
