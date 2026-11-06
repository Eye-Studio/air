import test from 'node:test';
import assert from 'node:assert/strict';
import { rayRadialSupport } from '../tools/ray-radial-support.mjs';

const R = 6371000;
const frame = (height = 400) => ({ radius: R, cameraHeight: height,
  cameraPosition: [0, 0, 400], bodyCenter: [0, 0, -R] });
const ray = (origin, direction, minimumT, maximumT) => ({ origin, direction, minimumT, maximumT });
function canonical(f, position) {
  const offset = f.cameraPosition.map((v, i) => v - f.bodyCenter[i]), length = Math.hypot(...offset);
  const up = offset.map(v => v / length), d = position.map((v, i) => v - f.cameraPosition[i]);
  const vertical = d.reduce((sum, v, i) => sum + v * up[i], 0);
  const tangent = d.map((v, i) => v - up[i] * vertical);
  const h = f.cameraHeight + vertical, tt = tangent.reduce((sum, v) => sum + v * v, 0);
  return (h * (2 * f.radius + h) + tt) / (Math.sqrt((f.radius + h) ** 2 + tt) + f.radius);
}
function dense(f, r, count = 1000) {
  const support = rayRadialSupport(f, r);
  assert.ok(Object.isFrozen(support)); assert.ok(Object.isFrozen(support.interval));
  for (let i = 0; i <= count; i++) {
    const t = i === count ? r.maximumT : r.minimumT + (r.maximumT - r.minimumT) * i / count;
    const position = r.origin.map((v, axis) => v + r.direction[axis] * t);
    const value = canonical(f, position);
    assert.ok(Number.isFinite(value));
    assert.ok(value >= support.interval[0] && value <= support.interval[1],
      `t=${t}: ${value} outside ${support.interval}`);
  }
  assert.equal(support.mappingCertificate, false);
  assert.equal(support.portableWgslCertificate, false);
  assert.equal(support.canRejectRay, false);
  return support.interval;
}

test('approaching/receding, tangent, nonunit and negative-height segments contain canonical samples', () => {
  for (const f of [frame(), frame(-500)]) for (const r of [
    ray([0, 0, 400], [0, 0, -2], 0, 1000),
    ray([0, 0, 400], [0, 0, 3], 50, 2000),
    ray([-20000, 0, 0], [2, 0, 0], 0, 20000),
    ray([-50000, -20000, 600], [2, .3, -.002], 20, 40000),
    ray([500, 500, -10000], [-.003, 2, .03], 3, 10000),
  ]) dense(f, r);
});

test('interior vertex preserves ray correlation instead of axis-box diagonal extrema', () => {
  const f = frame(), distance = 100000;
  const r = ray([-distance, distance, 0], [1, -1, 0], 0, 2 * distance);
  const interval = dense(f, r);
  assert.ok(interval[0] > -1e-3 && interval[0] <= 0);
  assert.ok(interval[1] < 1570);
  const endpoint = canonical(f, r.origin);
  assert.ok(interval[1] - endpoint < 1e-3);
  const point = dense(f, ray([10, 20, 30], [3, -2, 5], 7, 7));
  assert.ok(point[1] - point[0] < .001);
});

test('body center, almost central paths, and negative interior altitudes remain conservative', () => {
  for (const x of [0, 1e-8, 1, 100]) {
    const interval = dense(frame(), ray([x, 0, -R - 1000], [0, 0, 2], 0, 1000));
    assert.ok(interval[0] <= -R + x);
    assert.ok(interval[0] >= -R - .001);
  }
  dense(frame(), ray([0, 0, -R / 2], [0, .01, -1], 0, R));
});

test('rotated F32 frames, large origins, and tiny directions with enormous finite t', () => {
  const f = { radius: R, cameraHeight: -123, cameraPosition: [800000000, -500000000, 200000000],
    bodyCenter: [795000000, -504000000, 198000000] };
  dense(f, ray([800000100, -499999900, 200000500], [-200, 500, -20], 0, 100000));
  dense(frame(), ray([-500000000, 100000000, 700000000], [1000, -10, -500], 0, 1000000));
  dense(frame(), ray([-100, 50, 100], [1e-200, -2e-200, 3e-200], 1e200, 1e202));
  dense(frame(), ray([0, 0, 0], [Number.MIN_VALUE, 0, 0], 0, 1));
});

test('deterministic generated segments enclose dense canonical samples', () => {
  let seed = 8741;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let i = 0; i < 100; i++) {
    const f = frame(Math.fround((random() - .5) * 10000));
    f.cameraPosition = [0, 0, 0];
    f.bodyCenter = [Math.fround((random() - .5) * R), Math.fround((random() - .5) * R), -R];
    dense(f, ray(Array.from({ length: 3 }, () => (random() - .5) * 2e7),
      Array.from({ length: 3 }, () => (random() - .5) * 20), random() * 100, 100000), 100);
  }
});

test('result owns its frozen interval without mutating or retaining caller arrays', () => {
  const f = frame(), r = ray([1, 2, 3], [4, 5, 6], 1, 5);
  const before = structuredClone({ f, r });
  const support = rayRadialSupport(f, r), saved = [...support.interval];
  assert.deepEqual({ f, r }, before);
  f.cameraPosition.fill(0); f.bodyCenter.fill(0); r.origin.fill(0); r.direction.fill(0);
  assert.deepEqual(support.interval, saved);
  assert.throws(() => { support.interval[0] = 0; }, TypeError);
  const frozenFrame = Object.freeze({ ...before.f, cameraPosition: Object.freeze(before.f.cameraPosition),
    bodyCenter: Object.freeze(before.f.bodyCenter) });
  assert.deepEqual(rayRadialSupport(frozenFrame, before.r), support);
});

test('malformed frames, rays, parameters, endpoint overflow and zero directions are rejected', () => {
  const f = frame(), r = ray([0, 0, 0], [1, 0, 0], 0, 1);
  for (const bad of [null, {}, { ...f, radius: 0 }, { ...f, radius: R + .1 },
    { ...f, radius: Infinity }, { ...f, cameraHeight: .1 }, { ...f, cameraHeight: -R },
    { ...f, cameraPosition: [0, NaN, 0] }, { ...f, bodyCenter: [...f.cameraPosition] },
    { ...f, cameraPosition: [.1, 0, 0] }, { ...f, bodyCenter: [0, 0] }]) {
    assert.throws(() => rayRadialSupport(bad, r));
  }
  for (const bad of [null, {}, { ...r, origin: [0, 0] }, { ...r, origin: [0, Infinity, 0] },
    { ...r, origin: [1e9 + 1, 0, 0] }, { ...r, direction: [0, 0, 0] },
    { ...r, direction: [1e9 + 1, 0, 0] }, { ...r, direction: [NaN, 0, 0] },
    { ...r, minimumT: -1 }, { ...r, minimumT: 2 }, { ...r, maximumT: Infinity },
    { ...r, maximumT: NaN }, { ...r, minimumT: '0' }, { ...r, maximumT: 1e10 },
    { ...r, direction: [1e9, 0, 0], maximumT: Number.MAX_VALUE }]) {
    assert.throws(() => rayRadialSupport(f, bad));
  }
});
