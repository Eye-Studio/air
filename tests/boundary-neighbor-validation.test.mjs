import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBoundaryGpuNeighbors as validate } from './boundary-neighbor-validation.mjs';

const positions = new Float32Array([0, 0, 0, 0, .01, 0, 0, 0]);
const status = new Uint32Array([0, 2, 2, 2]);
const offsets = new Uint32Array([0, 2, 4]);
const neighbors = new Uint32Array([0, 1, 0, 1]);

test('GPU neighbor oracle checks complete, symmetric physical support', () => {
  assert.equal(validate(positions, 2, .024, offsets, neighbors, status).edges, 4);
  assert.throws(() => validate(positions, 2, .024, new Uint32Array([0, 1, 2]),
    new Uint32Array([0, 1]), status), /omitted/);
  assert.throws(() => validate(positions, 2, .024, new Uint32Array([0, 2, 3]),
    new Uint32Array([0, 1, 1]), status), /reverse edge/);
  assert.throws(() => validate(positions, 2, .024, new Uint32Array([0, 2, 4]),
    new Uint32Array([0, 0, 0, 1]), status), /ordering/);
});

test('GPU neighbor oracle rejects later-row corruption before searching it', () => {
  assert.throws(() => validate(positions, 2, .024, new Uint32Array([0, 999999, 4]),
    neighbors, status), /nonmonotonic/);
  assert.throws(() => validate(positions, 2, .024, offsets, neighbors,
    new Uint32Array([1, 2, 2, 2])), /incomplete/);
  const far = positions.slice(); far[4] = 1;
  assert.throws(() => validate(far, 2, .024, offsets, neighbors, status), /distant/);
});
