import test from 'node:test';
import assert from 'node:assert/strict';
import { screenPointPrefix } from '../tools/survey-point-view-prefix.mjs';

const leaf = (maximum = 342) => ({ directionBounds: [[0, 0], [-1, -.2], [0, 0]],
  result: { status: 'continuous-ray-bundle-candidate', sourceHeight: [Math.min(340, maximum), maximum], tRange: [0, 100] } });
test('subset prefix reserves canonical tolerance and never exceeds inspected interval', () => {
  const result = screenPointPrefix(leaf(), 348, [0, 1, 0]);
  assert.equal(result.continuousPrefixSupremumMeters, 5.95);
  assert.equal(result.acceptance, .05);
  assert.equal(screenPointPrefix(leaf(349), 348, [0, 1, 0]).continuousPrefixSupremumMeters, 0);
  assert.equal(screenPointPrefix(leaf(0), 348, [0, 1, 0]).continuousPrefixSupremumMeters, 100);
});
test('unknown bundles cannot authorize a prefix and invalid bases are rejected', () => {
  assert.equal(screenPointPrefix({ result: { status: 'fallback' } }, 348, [0, 1, 0]), null);
  assert.throws(() => screenPointPrefix(leaf(), 348, [0, 2, 0]), /basis/);
  const invalid = leaf(); invalid.directionBounds[0] = [1, -1];
  assert.throws(() => screenPointPrefix(invalid, 348, [0, 1, 0]), /shape/);
});
