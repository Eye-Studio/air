import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePrimaryViewCover, primaryCoverCamera } from '../tools/primary-view-cover-fixture.mjs';
import { hash } from '../tools/planet-mesh-seed-fixture.mjs';

function synthetic() {
  const radius = 1000000, width = 1280, height = 720;
  const view = { position: { x: 0, y: 0, z: radius + 200000 },
    forward: { x: 0, y: 0, z: -1 }, width, height, verticalFovDegrees: 60 };
  const fixture = { width, height, view, camera: primaryCoverCamera(view), meshes: [{}],
    shaderSha256: hash('synthetic shader'), triangles: 2, maximumPixelError: .75, scope: 'synthetic plane only' };
  const mesh = {
    bodyHigh: new Float32Array([-300000, -300000, radius, 300000, -300000, radius,
      -300000, 300000, radius, 300000, 300000, radius]),
    bodyLow: new Float32Array(12), indices: new Uint32Array([0, 1, 2, 1, 3, 2]),
  };
  const source = { radius, sampleHeight: (lat, lon) =>
    radius / (Math.cos(lat * Math.PI / 180) * Math.cos(lon * Math.PI / 180)) - radius };
  const expected = { fixture, cover: { meshes: [mesh], screenError: {
    assessments: [{ positionErrorMeters: .05 }],
  } }, source, preparationMs: 0 };
  const samples = [], tangent = Math.tan(Math.PI / 6);
  for (let y = 20; y < height; y += 40) for (let x = 20; x < width; x += 40) {
    const u = (x + .5 - width / 2) / height, v = (y + .5 - height / 2) / height;
    samples.push([x, y, 0, 0, 1, 200000 * Math.hypot(2 * u * tangent, 2 * v * tangent, 1)]);
  }
  const report = { status: 'GPU_COMPLETE', phase: 'disposed', errors: [],
    fixtureSha256: hash(JSON.stringify(fixture, null, 2)), shaderSha256: fixture.shaderSha256,
    uploadedMeshes: 1, nonfinite: 0, totalHits: width * height, omittedDrawHits: 0,
    omittedEncoderNonfinite: width * height, samples };
  return { report, expected };
}

test('synthetic plane passes all 576 samples without mutating report or expected data', () => {
  const { report, expected } = synthetic();
  const reportBefore = structuredClone(report);
  const { sampleHeight } = expected.source;
  const snapshot = () => structuredClone({ ...expected, source: { radius: expected.source.radius } });
  const expectedBefore = snapshot();
  const result = analyzePrimaryViewCover(report, expected);
  assert.equal(result.status, 'PASS');
  assert.deepEqual(result.errors, []);
  assert.equal(result.samples, 576);
  assert.equal(result.meshes, 1);
  assert.equal(result.triangles, 2);
  assert.ok(result.maximumDepthErrorMeters < 1e-6);
  assert.ok(result.maximumRadialResidualMeters < 1e-6);
  assert.deepEqual(report, reportBefore);
  assert.deepEqual(snapshot(), expectedBefore);
  assert.equal(expected.source.sampleHeight, sampleHeight);
});

test('even one missing full-view pixel rejects completion', () => {
  const { report, expected } = synthetic();
  report.totalHits--;
  assert.throws(() => analyzePrimaryViewCover(report, expected), /identity\/completion\/coverage/);
});

test('five-metre corrupted depth is rejected against the independent triangle oracle', () => {
  const { report, expected } = synthetic();
  report.samples[0][5] += 5;
  const result = analyzePrimaryViewCover(report, expected);
  assert.equal(result.status, 'REJECT');
  assert.ok(result.errors.some(error => error.startsWith('depth ')));
  assert.ok(result.maximumDepthErrorMeters > 4.99);
});

for (const [name, change, message] of [
  ['off-grid coordinate', samples => { samples[0][0]++; }, /sample grid/],
  ['duplicate coordinate', samples => { samples[1] = [...samples[0]]; }, /sample grid/],
  ['nonfinite distance', samples => { samples[0][5] = NaN; }, /sample shape/],
  ['nonfinite normal', samples => { samples[0][2] = Infinity; }, /sample shape/],
  ['missing sample', samples => { samples.pop(); }, /identity\/completion\/coverage/],
]) {
  test(`${name} throws instead of accepting malformed samples`, () => {
    const { report, expected } = synthetic();
    change(report.samples);
    assert.throws(() => analyzePrimaryViewCover(report, expected), message);
  });
}

for (const normal of [[0, 0, -1], [0, 0, 2], [0, 0, 0]]) {
  test(`invalid normal ${normal.join(',')} is rejected`, () => {
    const { report, expected } = synthetic();
    report.samples[0].splice(2, 3, ...normal);
    const result = analyzePrimaryViewCover(report, expected);
    assert.equal(result.status, 'REJECT');
    assert.ok(result.errors.some(error => error.startsWith('normal ')));
  });
}

test('nonfinite canonical source and invalid expected bounds throw', () => {
  for (const height of [NaN, Infinity, -Infinity]) {
    const { report, expected } = synthetic();
    expected.source.sampleHeight = () => height;
    assert.throws(() => analyzePrimaryViewCover(report, expected), /canonical reference finite bound/);
  }
  for (const bound of [NaN, Infinity, -Infinity, -.01]) {
    const { report, expected } = synthetic();
    expected.cover.screenError.assessments[0].positionErrorMeters = bound;
    assert.throws(() => analyzePrimaryViewCover(report, expected), /canonical reference finite bound/);
  }
});

test('Air half-height UV maps to the physical tangent at 10, 60 and 120 degrees', () => {
  for (const verticalFovDegrees of [10, 60, 120]) {
    const view = { position: { x: 0, y: 0, z: 1200000 },
      forward: { x: 0, y: 0, z: -1 }, verticalFovDegrees };
    const before = structuredClone(view), camera = primaryCoverCamera(view);
    const physicalTangent = Math.tan(verticalFovDegrees * Math.PI / 360);
    assert.ok(Math.abs(.5 * Math.tan(camera.fov * Math.PI / 360) - physicalTangent) < 1e-14);
    assert.deepEqual(camera.position, view.position);
    assert.deepEqual(camera.forward, view.forward);
    assert.deepEqual(camera.right, { x: 1, y: 0, z: 0 });
    assert.deepEqual(camera.up, { x: 0, y: 1, z: 0 });
    assert.deepEqual(view, before);
  }
});

test('physical FOV rejects invalid inputs rather than coercing them', () => {
  for (const verticalFovDegrees of [undefined, null, false, '60', NaN, Infinity, -Infinity, -1, 0, 170, 180]) {
    assert.throws(() => primaryCoverCamera({ verticalFovDegrees }),
      { name: 'RangeError', message: /Primary physical FOV/ });
  }
});
