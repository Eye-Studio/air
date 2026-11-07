import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../../tools/dof-prefilter-gpu.mjs';

export function readDofMeanFrames(root, result) {
  assert.ok(Number.isInteger(result.frames) && result.frames > 0 && result.frames <= 16);
  assert.ok(/^(near|far)-[a-z0-9.-]+$/.test(result.name));
  const mean = new Float64Array(64 * 64 * 4);
  for (let seed = 0; seed < result.frames; seed++) {
    const raw = gunzipSync(readFileSync(new URL(`${result.name}-${result.mode}-${seed}.bin.gz`, root)),
      { maxOutputLength: mean.length * 2 });
    assert.equal(raw.length, mean.length * 2);
    for (let i = 0; i < mean.length; i++) mean[i] += decodeHalf(raw.readUInt16LE(i * 2)) / result.frames;
  }
  return mean;
}
