import assert from 'node:assert/strict';
import { createOpticalEvidenceReader } from './optical-evidence-reader.mjs';
import { createCharacterShadowBvh } from '../../engine/character/shadow-bvh.mjs';

const ROOT = new URL('../../docs/evidence/optical-scheduling-lab-20261108/', import.meta.url);
function floats(bytes) {
  assert.equal(bytes.length % 4, 0);
  const values = new Float32Array(bytes.length / 4);
  for (let i = 0; i < values.length; i++) { values[i] = bytes.readFloatLE(i * 4); assert.ok(Number.isFinite(values[i])); }
  return values;
}
function finiteArray(value, length) {
  assert.ok(Array.isArray(value) && value.length === length);
  for (let i = 0; i < length; i++) assert.ok(Object.hasOwn(value, i) && Number.isFinite(value[i]));
}

/** CPU reconstruction of one authenticated 64-frame Lab sequence, not runtime
 * acceptance. Public arrays are caller-owned snapshots. buildBvh() uses private
 * authenticated inputs and returns a fresh Float32Array, never a 64-packet cache. */
export async function loadOpticalLabMotionFrames() {
  const archive = await createOpticalEvidenceReader(ROOT);
  const report = JSON.parse(await archive.readArtifact('report.json'));
  assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
  assert.equal(report.width, 512); assert.equal(report.height, 320);
  assert.equal(report.frames, 64); assert.equal(report.records.length, 64);
  for (const flag of ['qualityAccepted', 'ordinaryAccepted', 'performanceAccepted']) assert.equal(report[flag], false);
  async function read(name) {
    const pin = report.pins[name], indexed = archive.index.artifacts[name]; assert.ok(pin && indexed, name);
    assert.equal(pin.bytes, indexed.bytes); assert.equal(pin.sha256, indexed.sha256);
    return archive.readArtifact(name);
  }
  const indexBytes = await read('input-indices.bin'); assert.equal(indexBytes.length, 94800 * 3 * 4);
  const indices = new Uint32Array(indexBytes.length / 4);
  for (let i = 0; i < indices.length; i++) indices[i] = indexBytes.readUInt32LE(i * 4);
  const poses = [floats(await read('lab-pose0-positions.bin')), floats(await read('lab-pose1-positions.bin'))];
  assert.equal(poses[0].length, 65691 * 3); assert.equal(poses[1].length, poses[0].length);
  for (const index of indices) assert.ok(index < poses[0].length / 3);
  const uvs = floats(await read('lab-uvs.bin')); assert.equal(uvs.length, 65691 * 2);
  const scene = JSON.parse(await read('packed-scene.json'));
  assert.equal(scene.sphereCount, 31); assert.equal(scene.boxCount, 8); assert.equal(scene.lineLightCount, 2);
  const template = await read('frame1-uniform.bin'); assert.equal(template.length, 512);
  const captures = new Map();
  for (const frame of [1, 16, 32, 48, 64]) {
    const uniform = await read(`frame${frame}-uniform.bin`), bvh = await read(`frame${frame}-bvh.bin`);
    assert.equal(uniform.length, 512); assert.equal(bvh.length % 4, 0);
    assert.equal(bvh.length / 4, -template.readFloatLE(98 * 4) * 8 + 94800 * 16);
    captures.set(frame, uniform);
  }
  // Sort once from pose 0, exactly as the captured run did. Synchronous refits
  // stay private; callers receive independent packet snapshots below.
  const bvh = createCharacterShadowBvh(poses[0], indices);
  let previousCamera = report.records[0].cameraPosition;
  const frames = report.records.map((record, i) => {
    const frame = i + 1; assert.equal(record.frame, frame);
    const poseId = frame > 32 && frame <= 48 ? 1 : 0;
    assert.equal(record.poseId, poseId);
    assert.equal(record.rootShift, Math.max(0, Math.min(frame - 16, 16)) * .02);
    finiteArray(record.model, 16); finiteArray(record.cameraPosition, 3);
    assert.deepEqual(record.cameraPosition, [Math.max(0, Math.min(frame - 40, 8)) * .005, 1, -23]);
    assert.deepEqual(record.sequence, { sampleIndex: i, count: 64, seed: 0 });
    const model = Float32Array.from(record.model);
    assert.deepEqual([model[3], model[7], model[11], model[15]], [0, 0, 0, 1]);
    const uniform = Buffer.from(template);
    for (const start of [4, 32]) record.cameraPosition.forEach((v, c) => uniform.writeFloatLE(v, (start + c) * 4));
    previousCamera.forEach((v, c) => uniform.writeFloatLE(v, (108 + c) * 4));
    uniform.writeFloatLE(frame > 1 ? 1 : 0, 115 * 4);
    if (captures.has(frame)) assert.deepEqual(uniform, captures.get(frame), `frame${frame} uniform reconstruction`);
    previousCamera = record.cameraPosition;
    return { frame, poseId, rootShift: record.rootShift, positions: new Float32Array(poses[poseId]),
      model: new Float32Array(model), cameraPosition: [...record.cameraPosition], uniform,
      buildBvh() {
        // Keep original pose-0 partition/escape topology even for pose-1 frames.
        bvh.refit(poses[poseId], uvs, model);
        return bvh.data.slice();
      } };
  });
  return { scene, indices: new Uint32Array(indices), frames };
}
