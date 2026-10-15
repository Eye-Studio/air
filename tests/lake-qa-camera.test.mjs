import test from 'node:test';
import assert from 'node:assert/strict';
import { createLakeQaCamera, createLakeQaWitnesses } from '../env/browser/lake-qa.mjs';

const water = {
  baseLevel: -1, lakeRadius: 210,
  transform: {
    origin: { x: 6371000, y: 15, z: -30 },
    east: { x: 0, y: 1, z: 0 }, up: { x: 1, y: 0, z: 0 },
    south: { x: 0, y: 0, z: 1 },
  },
};

test('lake bottom view changes direction, not camera height or planetary frame', () => {
  const surface = createLakeQaCamera(water);
  const bottom = createLakeQaCamera(water, false, true);
  const underwater = createLakeQaCamera(water, true);
  assert.deepEqual(bottom.eye, surface.eye);
  assert.equal(surface.eye.x, water.transform.origin.x + water.baseLevel + 2);
  assert.ok(bottom.aim.x < bottom.eye.x - 7);
  assert.ok(underwater.aim.x > underwater.eye.x + 7);
  assert.deepEqual(bottom.up, water.transform.up);
  assert.equal(underwater.cameraMeanPlaneHeight, -2);
});

test('QA contains submerged and interface-crossing objects in the authored frame', () => {
  const [submerged, crossing] = createLakeQaWitnesses(water);
  const localHeight = item => item.pos.x - water.transform.origin.x - water.baseLevel;
  assert.ok(localHeight(submerged) + submerged.radius < -0.26);
  assert.ok(localHeight(crossing) - crossing.radius < -0.26);
  assert.ok(localHeight(crossing) + crossing.radius > 0.26);
  assert.equal(submerged.pos.y, water.transform.origin.y);
  assert.equal(crossing.pos.y, water.transform.origin.y - 1.5);
  assert.throws(() => createLakeQaWitnesses({}), /Lake QA requires/);
});
