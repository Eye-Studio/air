import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { prepareCapturedHeightHierarchies } from '../tools/captured-height-hierarchies.mjs';
import { createWorldHeightSupport } from '../tools/world-height-support.mjs';
import { capturedWorldHeightSupport } from '../tools/captured-world-height-support.mjs';

const R = 6371000;
function fixture(version = 4) {
  const parent = decodeGlobalRelief(encodeGlobalRelief(36, 18,
    Float32Array.from({ length: 36 * 18 }, (_, i) => ((i * 17) % 101) - 50)));
  function field(lon, shift) {
    const values = new Float32Array(17 * 17);
    values.forEach((_, i) => { values[i] = shift + 20 + (i * 29 % 41); });
    return createPointHeightField(new Uint8Array(values.buffer), { width: 17, height: 17,
      grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855,
      units: 'metres', origin: [lon, .08], step: [.01, -.01] }, { blendCells: 4 });
  }
  const a = createPointRelief(parent, field(-.08, 100), { radius: R });
  const c = createPointRelief(parent, field(.08, 300), { radius: R });
  const packet = (version === 4 ? composePointReliefCamera(a, c, { radius: R }) : a).gpuPacket(R,
    { bodyCenter: [0, 0, -R], renderOrigin: [0, 0, 0] });
  return { packet, snapshot: prepareCapturedHeightHierarchies(packet), frame: {
    radius: R, cameraHeight: 500, cameraPosition: [0, 0, 500], bodyCenter: [0, 0, -R] } };
}
function denseBox(model, box, options) {
  const bound = model.query(box, options);
  for (let x = 0; x <= 4; x++) for (let y = 0; y <= 4; y++) for (let z = 0; z <= 4; z++) {
    const p = [x, y, z].map((n, i) => box.minimum[i] + (box.maximum[i] - box.minimum[i]) * n / 4);
    const sample = model.sample(p);
    for (const [key, value] of [['surfaceHeight', sample.height], ['radialAltitude', sample.radialAltitude], ['field', sample.field]]) {
      assert.ok(value >= bound[key][0] && value <= bound[key][1], `${key}: ${value} outside ${bound[key]} at ${p}`);
    }
  }
  return bound;
}
test('v3/v4 world boxes compose point cores, blends, moat, parent and camera without inferred exclusivity', () => {
  for (const version of [3, 4]) {
    const f = fixture(version), model = createWorldHeightSupport(f.snapshot, f.frame);
    for (const x of [-20000, -8000, -3000, 0, 3000, 8000, 16000, 25000]) {
      const box = { minimum: [x - 1200, -1200, -500], maximum: [x + 1200, 1200, 900] };
      const bound = denseBox(model, box);
      assert.equal(bound.canRejectRay, false);
      assert.equal(bound.mappingCertificate, false);
      assert.equal(bound.portableWgslCertificate, false);
      assert.equal(bound.frameCoherenceCertificate, false);
      assert.equal(bound.published, false);
    }
  }
});
test('global seams, polar boxes, interior and uncertain point horizon retain broad fallback support', () => {
  const f = fixture(), model = createWorldHeightSupport(f.snapshot, f.frame);
  for (const box of [
    { minimum: [-100, -100, -2 * R - 100], maximum: [100, 100, -2 * R + 100] },
    { minimum: [-100, R - 100, -R - 100], maximum: [100, R + 100, -R + 100] },
    { minimum: [-100, -R - 100, -R - 100], maximum: [100, -R + 100, -R + 100] },
    { minimum: [-100, -100, -R - 100], maximum: [100, 100, -R + 100] },
  ]) denseBox(model, box);
});
test('owned source/frame snapshots isolate mutations and work budget fallback keeps bounds', () => {
  const f = fixture(), frameBefore = structuredClone(f.frame), model = createWorldHeightSupport(f.snapshot, f.frame);
  const box = { minimum: [-5000, -2000, 0], maximum: [5000, 2000, 2000] };
  const first = model.query(box), sample = model.sample([0, 0, 0]);
  f.frame.cameraPosition.fill(999); f.frame.bodyCenter.fill(999); f.packet.fill(0);
  assert.deepEqual(model.frame, frameBefore);
  assert.deepEqual(model.query(box), first); assert.deepEqual(model.sample([0, 0, 0]), sample);
  const plusZero = createWorldHeightSupport(f.snapshot, { ...frameBefore, cameraPosition: [0, 0, 500] });
  const minusZero = createWorldHeightSupport(f.snapshot, { ...frameBefore, cameraPosition: [-0, 0, 500] });
  assert.notEqual(plusZero.frameSha256, minusZero.frameSha256, 'frame fingerprint retains signed-zero F32 bits');
  assert.ok(Object.isFrozen(first.surfaceHeight)); assert.ok(Object.isFrozen(first.supports.actor.coordinate.x));
  assert.throws(() => { first.field[0] = 999; }, TypeError);
  const fallback = denseBox(model, box, { maxWork: 1 });
  assert.ok(Object.values(fallback.sourceRanges).filter(Boolean).every(r => r.scope === 'global-budget-fallback'));
});
test('forged snapshots, mismatched radii and invalid frames/boxes/budgets fail closed', () => {
  const f = fixture(), model = createWorldHeightSupport(f.snapshot, f.frame);
  assert.throws(() => createWorldHeightSupport({ ...f.snapshot }, f.frame), /Owned captured/);
  for (const frame of [{ ...f.frame, radius: R + 1 }, { ...f.frame, cameraHeight: NaN },
    { ...f.frame, cameraHeight: -R },
    { ...f.frame, cameraPosition: [0.1, 0, 500] }, { ...f.frame, cameraPosition: [...f.frame.bodyCenter] }]) {
    assert.throws(() => createWorldHeightSupport(f.snapshot, frame));
  }
  for (const box of [null, {}, { minimum: [1, 0, 0], maximum: [0, 0, 0] }, { minimum: [NaN, 0, 0], maximum: [0, 0, 0] }]) {
    assert.throws(() => model.query(box));
  }
  for (const maxWork of [0, 1.5, Infinity, 1000001]) assert.throws(() => model.query({ minimum: [0, 0, 0], maximum: [1, 1, 1] }, { maxWork }));
  assert.throws(() => capturedWorldHeightSupport(Buffer.alloc(16)), /Original217/);
  assert.throws(() => capturedWorldHeightSupport(Buffer.from(new SharedArrayBuffer(16))), /non-shared capture buffer/);
  assert.throws(() => capturedWorldHeightSupport(null), /non-shared capture buffer/);
});
test('segment queries retain radial correlation and enclose source samples along nonunit rays', () => {
  const f = fixture(), model = createWorldHeightSupport(f.snapshot, f.frame);
  for (const ray of [
    { origin: [0, 0, 500], direction: [2, .2, .01], minimumT: 0, maximumT: 5000 },
    { origin: [20000, 0, 800], direction: [-2, 0, -.1], minimumT: 100, maximumT: 10000 },
    { origin: [-10000, 500, -100], direction: [.2, -.1, 1], minimumT: 0, maximumT: 1000 },
  ]) {
    const result = model.querySegment(ray);
    assert.equal(result.queryKind, 'ray-segment-numerical-model');
    assert.equal(result.canRejectRay, false);
    for (let i = 0; i <= 100; i++) {
      const t = ray.minimumT + (ray.maximumT - ray.minimumT) * i / 100;
      const sample = model.sample(ray.origin.map((n, k) => n + ray.direction[k] * t));
      assert.ok(result.radialAltitude[0] <= sample.radialAltitude && sample.radialAltitude <= result.radialAltitude[1]);
      assert.ok(result.field[0] <= sample.field && sample.field <= result.field[1]);
    }
  }
});
const actual = process.env.AIR_WORLD_SUPPORT_CAPTURE || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
test('actual retained217 frame layout and all parent/point support ranges enclose dense QA samples',
  { skip: !existsSync(actual) && 'Retained217 capture absent' }, () => {
    const owned = capturedWorldHeightSupport(readFileSync(actual));
    assert.equal(owned.model.frame.radius, R); assert.equal(owned.model.frame.cameraHeight, 370);
    assert.deepEqual(owned.model.frame.cameraPosition, [0, 0, 0]);
    assert.equal(owned.model.frameSha256, '71a9749136bb19c9b00268b1e6020f3eefad59d4681aaaa597ed81174fa8f657');
    for (const size of [1, 10, 100, 1000, 5000, 20000]) {
      denseBox(owned.model, { minimum: [-size, -size, -size], maximum: [size, size, size] });
    }
    const near = owned.model.query({ minimum: [-1, -1, -1], maximum: [1, 1, 1] });
    assert.ok(near.surfaceHeight[0] > 340 && near.surfaceHeight[1] < 342);
    assert.equal(near.classification, 'positive-in-numerical-model');
    assert.deepEqual(Object.keys(near.sourceRanges), ['coarse', 'fine', 'actor']);
    assert.ok(Math.abs((near.supports.fine.rectangle.x0 + near.supports.fine.rectangle.x1) / 2 - 300.5) < .001,
      'actual canonical fine-grid origin is +0.5, not +1');
    const up = owned.model.frame.bodyCenter.map(v => -v);
    const length = Math.hypot(...up);
    const positionAt = (lat, lon) => {
      const p = lat * Math.PI / 180, l = lon * Math.PI / 180;
      const dir = [Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l)];
      return dir.map((v, i) => v * (R + 500) - up[i] / length * (R + 370));
    };
    const fine = owned.snapshot.sources.fine;
    for (const east of [-.01, 0, .25, .5, 5, 9.5, 9.75, 10, 10.01]) {
      const p = positionAt(fine.north - 5, fine.west + east);
      denseBox(owned.model, { minimum: p.map(v => v - 2), maximum: p.map(v => v + 2) });
    }
    for (const south of [-.01, 0, .25, .5, 5, 9.5, 9.75, 10, 10.01]) {
      const p = positionAt(fine.north - south, fine.west + 5);
      denseBox(owned.model, { minimum: p.map(v => v - 2), maximum: p.map(v => v + 2) });
    }
    const normalizedUp = up.map(v => v / length);
    const ray = { origin: normalizedUp.map(v => v * 2), direction: [0, normalizedUp[2], -normalizedUp[1]], minimumT: 0, maximumT: 2000 };
    const segment = owned.model.querySegment(ray), box = owned.model.query(segment.worldBox);
    assert.ok(segment.radialAltitude[1] - segment.radialAltitude[0] < 1, 'correlated near-tangent altitude should stay narrow');
    assert.ok(box.radialAltitude[1] - box.radialAltitude[0] > 1000, 'world AABB intentionally loses radial correlation');
    assert.equal(segment.classification, 'positive-in-numerical-model');
    assert.equal(box.classification, 'unresolved');
    assert.equal(segment.canRejectRay, false);
    for (let t = 0; t <= 2000; t += 10) {
      const sample = owned.model.sample(ray.origin.map((n, i) => n + ray.direction[i] * t));
      assert.ok(segment.field[0] <= sample.field && sample.field <= segment.field[1]);
    }
  });
