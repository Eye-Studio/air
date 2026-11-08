import test from 'node:test';
import assert from 'node:assert/strict';
import { loadOpticalLabMotionFrames } from '../tools/helpers/optical-lab-motion-frames.mjs';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';

const loaded = loadOpticalLabMotionFrames();
const archive = createOpticalEvidenceReader(new URL('../docs/evidence/optical-scheduling-lab-20261108/', import.meta.url));
const bytes = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength);

test('all 64 records reconstruct exact captured uniforms with consecutive previous cameras', async () => {
  const { frames, scene } = await loaded, a = await archive;
  assert.equal(frames.length, 64); assert.equal(scene.lineLightCount, 2); assert.equal(scene.boxCount, 8);
  const template = await a.readArtifact('frame1-uniform.bin');
  const changed = new Set([4, 5, 6, 32, 33, 34, 108, 109, 110, 115]);
  for (const [i, frame] of frames.entries()) {
    assert.equal(frame.frame, i + 1);
    const previous = frames[Math.max(0, i - 1)].cameraPosition;
    for (let c = 0; c < 3; c++) {
      assert.equal(frame.uniform.readFloatLE((108 + c) * 4), Math.fround(previous[c]));
      for (const start of [4, 32]) assert.equal(frame.uniform.readFloatLE((start + c) * 4), Math.fround(frame.cameraPosition[c]));
    }
    assert.equal(frame.uniform.readFloatLE(115 * 4), i > 0 ? 1 : 0);
    for (let word = 0; word < 128; word++) if (!changed.has(word))
      assert.equal(frame.uniform.readUInt32LE(word * 4), template.readUInt32LE(word * 4));
  }
  for (const n of [1, 16, 32, 48, 64]) assert.deepEqual(frames[n - 1].uniform, await a.readArtifact(`frame${n}-uniform.bin`));
});

test('five freshly generated BVHs match complete retained packets and literal word transforms', async () => {
  const { frames, indices } = await loaded, a = await archive;
  for (const n of [1, 16, 32, 48, 64]) {
    const frame = frames[n - 1], bvh = frame.buildBvh();
    assert.ok(bvh instanceof Float32Array);
    assert.deepEqual(bytes(bvh), await a.readArtifact(`frame${n}-bvh.bin`));
    const base = frame.uniform.readFloatLE(99 * 4), m = frame.model;
    for (let triangle = 0; triangle < indices.length / 3; triangle++) for (let corner = 0; corner < 3; corner++) {
      const p = indices[triangle * 3 + corner] * 3;
      const x = frame.positions[p], y = frame.positions[p + 1], z = frame.positions[p + 2];
      for (let axis = 0; axis < 3; axis++) {
        const expected = Math.fround(m[12 + axis] + m[axis] * x + m[4 + axis] * y + m[8 + axis] * z);
        assert.ok(Object.is(bvh[base + triangle * 16 + corner * 3 + axis], expected));
      }
    }
  }
});

test('root/pose/camera phases follow the actual consecutive schedule, not interpolated snapshots', async () => {
  const { frames } = await loaded;
  for (const [i, f] of frames.entries()) {
    const n = i + 1;
    assert.equal(f.poseId, n >= 33 && n <= 48 ? 1 : 0);
    assert.equal(f.rootShift, Math.min(16, Math.max(0, n - 16)) * .02);
    assert.equal(f.cameraPosition[0], Math.min(8, Math.max(0, n - 40)) * .005);
    assert.equal(f.model[12], Math.fround(frames[0].model[12] + f.rootShift));
  }
  assert.deepEqual(frames[0].positions, frames[31].positions);
  assert.notDeepEqual(frames[31].positions, frames[32].positions);
  assert.deepEqual(frames[0].positions, frames[48].positions);
});

test('returned inputs and generated packets cannot mutate archive or later generated frames', async () => {
  const value = await loadOpticalLabMotionFrames(), a = await archive;
  const before = value.frames[0].buildBvh();
  value.indices.fill(0); value.frames[0].positions.fill(0); value.frames[0].model.fill(0);
  value.frames[0].cameraPosition.fill(0); value.frames[0].uniform.fill(0); value.scene.centers.fill(0);
  const after = value.frames[0].buildBvh(); assert.notEqual(after, before); assert.deepEqual(after, before);
  before.fill(0); assert.deepEqual(bytes(after), await a.readArtifact('frame1-bvh.bin'));
  assert.notEqual(value.frames[1].positions[0], 0);
  assert.deepEqual(value.frames[1].uniform, (await loaded).frames[1].uniform);
});
