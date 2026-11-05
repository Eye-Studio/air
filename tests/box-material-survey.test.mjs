import test from 'node:test';
import assert from 'node:assert/strict';
import { surveyBoxMaterialWords } from '../tools/survey-box-materials.mjs';

test('material census uses active count, 24-word stride and strict half threshold', () => {
  const u = new Uint8Array(128), b = new Uint8Array(32 * 24 * 4);
  const uv = new DataView(u.buffer), bv = new DataView(b.buffer);
  uv.setFloat32(124, 4, true);
  for (const [i, value] of [-1, 0, .499, .5].entries()) bv.setFloat32((i * 24 + 20) * 4, value, true);
  bv.setFloat32((4 * 24 + 20) * 4, NaN, true);
  const r = surveyBoxMaterialWords(u, b);
  assert.equal(r.earlyReturnBoxes, 3); assert.equal(r.materialBodyEligibleBoxes, 1);
  uv.setFloat32(124, 0, true); assert.deepEqual(surveyBoxMaterialWords(u, b).materials, []);
  uv.setFloat32(124, 5, true); assert.throws(() => surveyBoxMaterialWords(u, b), /Finite/);
  for (const n of [-1, .5, 33, NaN]) {
    uv.setFloat32(124, n, true); assert.throws(() => surveyBoxMaterialWords(u, b), /count/);
  }
  assert.throws(() => surveyBoxMaterialWords(u, b.subarray(1)), /extents/);
  assert.throws(() => surveyBoxMaterialWords(u.subarray(1), b), /extents/);
});
