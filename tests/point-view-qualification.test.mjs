import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { boundPointFrameSegment, boundPointFrameRayBundle } from '../engine/terrain/point-frame-segment.mjs';
import { createPointViewQualifier, boundPrimaryCameraDirections, planPointViewQualification } from '../engine/terrain/point-view-qualification.mjs';
import { buildPointViewQualificationFixture, verifyPointViewQualificationGpu, buildPointViewRootFixture } from '../tools/point-view-qualification-fixture.mjs';
import { analyzePrimaryPointRootGpu } from '../tools/primary-point-root-gpu.mjs';
import { reconstructPrimaryRay } from '../tools/qualify-primary-point-depths.mjs';
import { createPointViewRootWGSL } from '../shaders/webgpu/point-view-root.mjs';
import { createBracketedReliefRefinementWGSL } from '../shaders/webgpu/bracketed-relief-refinement.mjs';
const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
function source() {
  const frame = new Float32Array(32);
  frame.set([0, 0, 0, 6371000, 1, 0, 0, 65, 0, 1, 0, 65, 0, 0, 1, 4, 32, 32, 1e5, -1e5, 0, 1, 0, 0, 0, 0, 0, 0, 1, 3855]);
  return { frame, samples: new Float32Array(65 * 65), radius: 6371000,
    camera: { position: [0, 0, 1000], up: [0, 0, 1], height: 1000 } };
}
test('bundle interval equals scalar interval for singleton directions and encloses a dense direction set', () => {
  const { frame } = source(), origin = { x: 0, y: 0, z: 1000 }, tRange = [0, 1010];
  const singleton = [0, 0, -1], direction = { x: 0, y: 0, z: -1 };
  assert.deepEqual(boundPointFrameRayBundle({ frame, origin, directionBounds: singleton.map(v => [v, v]), tRange }),
    boundPointFrameSegment({ frame, origin, direction, tRange }));
  const bundle = boundPointFrameRayBundle({ frame, origin, directionBounds: [[-.1, .1], [-.1, .1], [-1, -.99]], tRange });
  for (let i = 0; i < 25; i++) {
    const direction = { x: -.1 + .2 * (i % 5) / 4, y: -.1 + .2 * Math.floor(i / 5) / 4, z: -.995 };
    const scalar = boundPointFrameSegment({ frame, origin, direction, tRange });
    for (const key of ['coordinate', 'derivative']) for (const axis of ['x', 'y']) {
      assert.ok(bundle[key][axis][0] <= scalar[key][axis][0]); assert.ok(bundle[key][axis][1] >= scalar[key][axis][1]);
    }
  }
  assert.throws(() => boundPointFrameRayBundle({ frame, origin, directionBounds: [[1, -1], [0, 0], [0, 0]], tRange }), /interval/);
});
test('flat source qualifies an inward continuous bundle and owns inputs, not a GPU certificate', () => {
  const data = source(), owner = createPointViewQualifier(data);
  const request = { directionBounds: [[-.05, .05], [-.05, .05], [-1, -.99]] };
  const first = owner.inspect(request);
  assert.equal(first.status, 'continuous-ray-bundle-candidate'); assert.ok(first.derivative[1] < -.9);
  assert.ok(first.tRange[1] > 1000); assert.match(first.limitation, /no GPU rounding/);
  data.samples.fill(9999); data.frame.fill(0); data.camera.position.fill(99); data.camera.up.fill(0);
  assert.deepEqual(owner.inspect(request), first);
});
test('upward/unsupported/self-hit/distance/work-budget cases stay fallback', () => {
  const data = source(), owner = createPointViewQualifier(data);
  assert.equal(owner.inspect({ directionBounds: [[0, 0], [0, 0], [.99, 1]] }).reason, 'not-inward-ray-bundle');
  assert.equal(owner.inspect({ directionBounds: [[0, 0], [0, 0], [-1, -1]], maxDistance: 10 }).reason, 'prefix-distance-budget');
  assert.equal(createPointViewQualifier({ ...source(), camera: { position: [0, 0, .01], up: [0, 0, 1], height: .01 } })
    .inspect({ directionBounds: [[0, 0], [0, 0], [-1, -1]] }).reason, 'camera-not-outside-pure-point');
  assert.equal(createPointViewQualifier({ ...source(), maxVisitedBlocks: 1 })
    .inspect({ directionBounds: [[-.05, .05], [-.05, .05], [-1, -.99]] }).reason, 'source-query-work-budget');
  assert.throws(() => createPointViewQualifier({ ...source(), version: 4 }), /pure v3/);
  assert.throws(() => createPointViewQualifier({ ...source(), radius: 6371001 }), /contract/);
});
test('actual plan partitions the entire target with four continuously qualified leaves', async () => {
  const built = await buildPointViewQualificationFixture(), { plan } = built;
  assert.equal(plan.totalPixels, 440492); assert.equal(plan.qualifiedPixels, 440492); assert.equal(plan.leaves.length, 4);
  const marks = new Uint8Array(plan.totalPixels);
  const uniforms = Array.from(new Float32Array(built.uniform.buffer.slice(built.uniform.byteOffset, built.uniform.byteOffset + built.uniform.byteLength)));
  for (const leaf of plan.leaves) {
    const r = leaf.rectangle; assert.equal(leaf.result.status, 'continuous-ray-bundle-candidate');
    assert.ok(leaf.result.derivative[1] < 0);
    for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) marks[y * 788 + x]++;
    for (const [x, y] of [[r.x0, r.y0], [r.x1 - 1, r.y1 - 1]]) {
      const ray = reconstructPrimaryRay(uniforms, x, y);
      for (const [i, axis] of ['x', 'y', 'z'].entries()) assert.ok(ray.direction[axis] >= leaf.directionBounds[i][0] && ray.direction[axis] <= leaf.directionBounds[i][1]);
    }
  }
  assert.ok(marks.every(n => n === 1));
  const owner = { inspect: () => ({ status: 'fallback', reason: 'unknown' }) };
  const limited = planPointViewQualification(owner, uniforms, { maxLeaves: 4, maxDepth: 4 });
  assert.equal(limited.leaves.length, 4); assert.equal(limited.qualifiedPixels, 0);
  const bad = uniforms.slice(); bad[107] = 1;
  assert.throws(() => boundPrimaryCameraDirections(bad, { x0: 0, y0: 0, x1: 788, y1: 559 }), /unjittered/);
});
test('all-pixel GPU direction evidence passes; completed omitted leaf control is rejected', async () => {
  for (const omitted of [false, true]) {
    const built = await buildPointViewQualificationFixture({ omitLeaf: omitted });
    const report = await json('../docs/evidence/point-view-qualification-2026-11-03/' + (omitted ? 'omitted' : 'positive') + '/report.json');
    const result = verifyPointViewQualificationGpu(report, built);
    assert.equal(result.ok, !omitted); assert.equal(result.counted, 440492); assert.equal(result.violations, 0);
    assert.equal(result.unknown, omitted ? 110320 : 0);
    report.words[3] = 0; assert.throws(() => verifyPointViewQualificationGpu(report, built), /identity/);
  }
});
test('height-shell root uses source heights rather than seed bracket and retains observed GPU accuracy', async () => {
  const { packet, built } = await buildPointViewRootFixture();
  assert.ok(built.fixture.code.includes(createPointViewRootWGSL()));
  assert.match(createPointViewRootWGSL(), /\(cameraHeight - height\) \* \(2.0 \* radius/);
  assert.doesNotMatch(createPointViewRootWGSL(), /intersectGravityBodyShellRange\(ro, rd, radius \+ heights/);
  const recorded = await json('../docs/evidence/point-view-qualification-2026-11-03/root-height-v2/fixture.json');
  assert.deepEqual(recorded, built.fixture);
  const report = await json('../docs/evidence/point-view-qualification-2026-11-03/root-height-v2/report.json');
  const result = analyzePrimaryPointRootGpu(report, packet, built);
  assert.equal(result.ok, true); assert.equal(result.count, 256);
  assert.ok(result.maximumRefinedErrorMeters > .001 && result.maximumRefinedErrorMeters < .002);
  assert.throws(() => createBracketedReliefRefinementWGSL({ maxBracketMeters: 129 }), /width budget/);
});
