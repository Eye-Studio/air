import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRasterDepthReference, analyzePlanetMeshCoverReport } from '../tools/planet-mesh-cover-fixture.mjs';

const width = 192, height = 144, scale = Math.tan(55 * Math.PI / 360);
const hash = value => createHash('sha256').update(value).digest('hex');
const bytes = array => new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
const camera = { position: { x: 0, y: 0, z: 10 }, right: { x: 1, y: 0, z: 0 },
  up: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: -1 }, fov: 55 };
function geometricDepth(x, y) {
  const u = (x + .5 - width / 2) / height * scale;
  const v = (y + .5 - height / 2) / height * scale;
  return 10 * Math.sqrt(1 + u * u + v * v);
}
function fixture() {
  const positions = new Float32Array([-20, -20, 0, 20, -20, 0, -20, 20, 0, 20, 20, 0]);
  const indices = new Uint32Array([0, 1, 2, 1, 3, 2]);
  const mesh = { cell: { face: 'pz', level: 0, x: 0, y: 0 }, anchor: { x: 0, y: 0, z: 0 },
    generation: 'synthetic-plane', positions, indices, bodyHigh: positions.slice(),
    bodyLow: new Float32Array(positions.length), heights: new Float64Array(4),
    maxPackingErrorMeters: 0, maxBodySplitErrorMeters: 0 };
  const descriptor = (file, data) => ({ file, bytes: data.byteLength, sha256: hash(bytes(data)) });
  const spec = { name: 'synthetic-plane', radial: 10, distanceTolerance: .0001, camera: structuredClone(camera) };
  const cover = { generation: mesh.generation, meshes: [mesh], payloadBytes: positions.byteLength + indices.byteLength
    + mesh.bodyHigh.byteLength + mesh.bodyLow.byteLength + mesh.heights.byteLength };
  const shader = '@compute @workgroup_size(1) fn main() {}\n';
  const manifest = { schema: 1, source: { kind: 'synthetic-plane', radius: 1 }, width, height,
    shaderSha256: hash(shader), generation: mesh.generation, cells: 1, payloadBytes: cover.payloadBytes, triangles: 2,
    plan: { generation: mesh.generation, cells: [mesh.cell] }, meshes: [{
      cell: mesh.cell, anchor: mesh.anchor, generation: mesh.generation,
      maxPackingErrorMeters: 0, maxBodySplitErrorMeters: 0,
      positions: descriptor('positions.bin', positions), indices: descriptor('indices.bin', indices),
      bodyHigh: descriptor('high.bin', mesh.bodyHigh), bodyLow: descriptor('low.bin', mesh.bodyLow),
    }], cases: [spec], limits: 'Synthetic report contract, not a real globe or GPU acceptance.' };
  const readback = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    readback.set([0, 0, 1, geometricDepth(x, y)], (y * width + x) * 4);
  }
  const samples = Array.from({ length: 48 }, (_, i) => {
    const x = 12 + (i % 8) * 24, y = 12 + Math.floor(i / 8) * 24;
    return [x, y, 0, 0, 1, geometricDepth(x, y)];
  });
  const report = { schema: 1, status: 'GPU_COMPLETE', phase: 'disposed', errors: [],
    fixtureSha256: hash(JSON.stringify(manifest, null, 2)), shaderSha256: manifest.shaderSha256, uploadedMeshes: 1,
    cases: [{ name: spec.name, nonfinite: 0, totalHits: width * height, omittedDrawHits: 0,
      omittedEncoderNonfinite: width * height, fullReadbackSha256: hash(bytes(readback)), samples }] };
  return { report, expected: { fixture: manifest, cover, cookMs: 0 } };
}
function rejects(mutate, pattern) {
  const { report, expected } = fixture(); mutate(report, expected);
  const result = analyzePlanetMeshCoverReport(report, expected);
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some(error => pattern.test(error)), JSON.stringify(result.errors));
}

test('synthetic square plane accepts 48 independently authored analytic ray depths and normals', () => {
  const { report, expected } = fixture(), before = structuredClone({ report, expected });
  const result = analyzePlanetMeshCoverReport(report, expected);
  assert.equal(result.status, 'PASS', JSON.stringify(result.errors));
  assert.deepEqual(result.errors, []);
  assert.equal(result.meshes, 1); assert.equal(result.triangles, 2);
  assert.equal(result.rows[0].sampledHits, 48);
  assert.equal(result.rows[0].totalHits, width * height);
  assert.ok(result.rows[0].maxDistanceError < 1e-6);
  assert.ok(result.rows[0].maxRasterModelError < 1e-6);
  assert.deepEqual({ report, expected }, before, 'analyzer leaves caller evidence unchanged');
});

test('eight-fractional-bit projected triangle agrees with hand-analytic flat depth and misses outside', () => {
  // Already camera-relative, deliberately not generated through the analyzer.
  const part = { positions: new Float32Array([-1, -1, -10, 1, -1, -10, 0, 1, -10]),
    indices: new Uint32Array([0, 1, 2]) };
  const frame = new Float32Array(24);
  frame[4] = 1; frame[9] = 1; frame[14] = -1; frame[15] = scale; frame[18] = .01;
  const model = createRasterDepthReference([part], frame, width, height);
  for (const [x, y] of [[95, 71], [96, 72], [95, 80]]) {
    const u = (x + .5 - width / 2) / height * frame[15];
    const v = (y + .5 - height / 2) / height * frame[15];
    assert.ok(Math.abs(model(x, y) - 10 * Math.sqrt(1 + u * u + v * v)) < 1e-12);
  }
  assert.equal(model(0, 0), Infinity);
  assert.equal(model(191, 143), Infinity);
  const behind = { ...part, positions: new Float32Array([-1, -1, 10, 1, -1, 10, 0, 1, 10]) };
  assert.equal(createRasterDepthReference([behind], frame, width, height)(95, 71), Infinity);
});

test('forged identity, schema, GPU errors, incomplete status and undisposed resources reject', () => {
  for (const mutate of [
    r => r.schema = 2, r => delete r.schema, r => r.status = 'RUNNING', r => delete r.status,
    r => r.phase = 'readback', r => delete r.phase, r => r.errors = ['GPU error'], r => delete r.errors,
    r => r.fixtureSha256 = '0'.repeat(64), r => r.shaderSha256 = '0'.repeat(64),
    r => r.uploadedMeshes = 0, r => r.uploadedMeshes = 2, r => delete r.uploadedMeshes,
    r => r.cases = [],
  ]) rejects(mutate, /identity\/completion\/disposal/);
  rejects((r, e) => e.fixture.source.kind = 'forged', /identity\/completion\/disposal/);
});

test('omission controls, nonfinite counters and total hit bounds fail closed', () => {
  for (const mutate of [
    row => row.name = 'wrong', row => row.nonfinite = 1, row => delete row.nonfinite,
    row => row.omittedDrawHits = 1, row => delete row.omittedDrawHits,
    row => row.omittedEncoderNonfinite--, row => delete row.omittedEncoderNonfinite,
    row => row.totalHits = 1000, row => row.totalHits = width * height + 1,
    row => row.totalHits = 1001.5, row => row.totalHits = NaN,
  ]) rejects(r => mutate(r.cases[0]), /output\/controls/);
});

test('sample cardinality, record shape, exact grid coordinates and finite payload are required', () => {
  for (const mutate of [row => delete row.samples, row => row.samples.pop(),
    row => row.samples.push(row.samples[0]), row => row.samples[0].pop(), row => row.samples[0] = {}]) {
    rejects(r => mutate(r.cases[0]), /output\/controls/);
  }
  for (const [slot, value] of [[0, 13], [1, 13], [2, NaN], [3, Infinity], [4, NaN], [5, NaN]]) {
    rejects(r => r.cases[0].samples[0][slot] = value, /sample identity/);
  }
  rejects(r => { [r.cases[0].samples[0], r.cases[0].samples[1]] = [r.cases[0].samples[1], r.cases[0].samples[0]]; }, /sample identity/);
});

test('full readback hash is mandatory and must be a complete lowercase SHA256', () => {
  for (const value of [undefined, null, '', 'a'.repeat(63), 'a'.repeat(65), 'z'.repeat(64), 'A'.repeat(64)]) {
    rejects(r => r.cases[0].fullReadbackSha256 = value, /output\/controls/);
  }
  rejects(r => delete r.cases[0].fullReadbackSha256, /output\/controls/);
});

test('real depth errors and invalid normals fail the exact-ray gate without a raster-model waiver', () => {
  rejects(r => r.cases[0].samples[0][5] += .1, /depth\/normal/);
  rejects(r => r.cases[0].samples[0][5] = -1, /depth\/normal/);
  rejects(r => r.cases[0].samples[0].splice(2, 3, 0, 0, 0), /depth\/normal/);
  rejects(r => r.cases[0].samples[0].splice(2, 3, 0, 0, 2), /depth\/normal/);
  rejects(r => r.cases[0].samples[0].splice(2, 3, 0, 0, -1), /normal orientation/);
  const { report, expected } = fixture();
  report.cases[0].samples[0][5] += 633;
  const analysis = analyzePlanetMeshCoverReport(report, expected);
  assert.equal(analysis.status, 'FAIL');
  assert.ok(analysis.rows[0].maxDistanceError > 632);
  assert.ok(analysis.rows[0].maxRasterModelError > 632);
  assert.equal(expected.fixture.cases[0].distanceTolerance, .0001);
});
