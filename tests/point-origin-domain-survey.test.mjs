import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { projectPointOrigin, surveyPointCoordinates, surveyCapturedPointOrigins } from '../tools/survey-point-origin-domains.mjs';

test('point projection retains the canonical axis and far-hemisphere guard', () => {
  const frame = new Array(32).fill(0);
  frame[3] = 1000; frame[4] = 1; frame[9] = 1; frame[14] = 1;
  frame[16] = 4; frame[17] = 4; frame[18] = 100; frame[19] = -100; frame[21] = 1;
  assert.deepEqual(projectPointOrigin(frame, [0, 0, 0]), [4, 4]);
  const x = projectPointOrigin(frame, [10, 0, 0]);
  assert.equal(x[0], 4 + Math.atan2(10, 1000) * 100); assert.equal(x[1], 4);
  assert.equal(projectPointOrigin(frame, [0, 0, -1001]), null);
  frame[0] = 123456.7;
  assert.deepEqual(projectPointOrigin(frame, new Float32Array([10, 0, 0])), projectPointOrigin(frame, [10, 0, 0]));
  assert.throws(() => projectPointOrigin(frame, [NaN, 0, 0]));
});

test('origin census distinguishes single-cell edges from admitted 3x3 domains', () => {
  const result = surveyPointCoordinates([[2.1, 3.5], [2.125, 3.5], [2.5, 3.5], [3, 4], [-1, 2], null], 9, 9);
  assert.equal(result.count, 6); assert.equal(result.inside, 4); assert.equal(result.outside, 2);
  assert.equal(result.singleCellAdmitted, 1); assert.equal(result.neighborhoodAdmitted, 4);
  assert.equal(result.maxNearestCellEdge, .5);
  assert.deepEqual(result.cells, [{ cell: [2, 3], count: 3 }, { cell: [3, 4], count: 1 }]);
});

test('support edges and unsupported input fail closed, not as admitted cells', () => {
  const result = surveyPointCoordinates([[0, 0], [8, 8], null], 9, 9);
  assert.equal(result.singleCellAdmitted, 0); assert.equal(result.neighborhoodAdmitted, 0);
  assert.equal(surveyPointCoordinates([null], 9, 9).coordinateRange, null);
  for (const coordinates of [[], [[NaN, 1]], [[1]], [false]]) {
    assert.throws(() => surveyPointCoordinates(coordinates, 9, 9));
  }
  assert.throws(() => surveyPointCoordinates([[1, 1]], 3, 9));
});

test('authentic capture CLI refuses missing inputs instead of synthetic substitution', async () => {
  await assert.rejects(surveyCapturedPointOrigins(new URL('./fixtures/no-point-domain-capture/', import.meta.url).pathname), /ENOENT/);
});

test('capture identity is checked before decoding untrusted bytes', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'air-point-domain-'));
  try {
    await writeFile(path.join(directory, 'canonical.bin'), new Uint8Array(4));
    await assert.rejects(surveyCapturedPointOrigins(directory), /Authentic frame75 input differs: canonical.bin/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
