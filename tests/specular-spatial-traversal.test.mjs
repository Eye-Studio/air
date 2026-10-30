import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeSpecularSpatialTraversal } from '../tools/candidates/specular-traversal-diagnostics.mjs';

function capture(width, height, points) {
  const pitch = Math.ceil(width * 8 / 256) * 256;
  const data = new Uint16Array(pitch * height / 2);
  for (const [x, y] of points) {
    const at = y * pitch / 2 + x * 4;
    data.set([0x3c00, 0x3c00, 0x3c00, 0], at); // 1024 iterations, exhausted, eligible.
  }
  return [data, width, height, pitch];
}

test('spatial models distinguish horizontal and vertical divergent tails', () => {
  const horizontal = summarizeSpecularSpatialTraversal(...capture(8, 8, [[0, 0], [7, 0]]));
  const vertical = summarizeSpecularSpatialTraversal(...capture(8, 8, [[0, 0], [0, 7]]));
  assert.equal(horizontal.models['8x4'].exhaustedGroups, 1);
  assert.equal(horizontal.models['4x8'].exhaustedGroups, 2);
  assert.equal(vertical.models['8x4'].exhaustedGroups, 2);
  assert.equal(vertical.models['4x8'].exhaustedGroups, 1);
  assert.equal(horizontal.models['8x8'].laneSteps, 65536);
  assert.equal(horizontal.models['8x4'].usefulFraction, 2 / 32);
  assert.equal(horizontal.models['4x8'].tailLaneSteps, 65536);
});

test('empty and partial groups include virtual lanes without reading row padding', () => {
  const empty = summarizeSpecularSpatialTraversal(...capture(1, 1, []));
  assert.equal(empty.models['8x4'].laneSteps, 0);
  assert.equal(empty.models['8x4'].usefulFraction, 0);
  const args = capture(9, 9, [[8, 8]]);
  for (let y = 0; y < 9; y++) args[0].fill(0x7e00, y * 128 + 36, (y + 1) * 128);
  const report = summarizeSpecularSpatialTraversal(...args);
  for (const model of Object.values(report.models)) {
    assert.equal(model.activeGroups, 1);
    assert.equal(model.maxStepSum, 1024);
    assert.equal(model.exhaustedGroups, 1);
  }
  assert.throws(() => summarizeSpecularSpatialTraversal(args[0], 9, 9, 72), /shape/);
});
