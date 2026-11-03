import test from 'node:test';
import assert from 'node:assert/strict';
import { boundPrimaryCameraDirections as bound } from '../engine/terrain/primary-ray-envelope.mjs';

function camera() {
  const u = Array(124).fill(0);
  u[0] = 800; u[1] = 600; u[7] = 65; u[119] = -1;
  u[74] = -1; u[76] = 1; u[81] = 1;
  return u;
}
const rectangle = { x0: 300, y0: 200, x1: 306, y1: 207 };
const phases = [0, 1, 2, 3, 4];

// Independent scalar camera evaluation: no production helpers or offset table.
function scalarRay(u, x, y, phase) {
  let dx = 0, dy = 0;
  switch (phase) {
    case 1: dx = -.25; dy = -.25; break;
    case 2: dx = .25; dy = -.25; break;
    case 3: dx = -.25; dy = .25; break;
    case 4: dx = .25; dy = .25; break;
  }
  const sx = (x + .5 - u[0] / 2 + dx) / u[1];
  const sy = (u[1] / 2 - y - .5 + dy * u[119]) / u[1];
  const f = u.slice(72, 75), r = u.slice(76, 79), a = u.slice(80, 83);
  const fn = Math.hypot(...f), rn = Math.hypot(...r), an = Math.hypot(...a);
  const t = Math.tan(u[7] * Math.PI / 360);
  const ray = [0, 1, 2].map(i => f[i] / fn + sx * t * r[i] / rn + sy * t * a[i] / an);
  const n = Math.hypot(...ray);
  return ray.map(v => v / n);
}
function encloses(bounds, ray) {
  assert.notEqual(bounds, null);
  ray.forEach((v, i) => assert.ok(bounds[i][0] <= v && v <= bounds[i][1], `${v} outside axis ${i}: ${bounds[i]}`));
}
function randomGenerator() {
  let state = 0x1aa05;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
}
function rotateCamera(u, yaw, pitch, roll) {
  const f = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  const r = [Math.cos(yaw), 0, Math.sin(yaw)];
  const a = [-Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch)];
  u.splice(72, 3, ...f.map(v => v * 3));
  u.splice(76, 3, ...r.map((v, i) => (v * Math.cos(roll) + a[i] * Math.sin(roll)) * 2));
  u.splice(80, 3, ...a.map((v, i) => (v * Math.cos(roll) - r[i] * Math.sin(roll)) * 4));
}

test('all five phases and both Y signs enclose independent scalar rays on random rectangles', () => {
  const random = randomGenerator();
  for (const sign of [-1, 1]) for (let trial = 0; trial < 50; trial++) {
    const u = camera();
    u[0] = 50 + Math.floor(random() * 1200); u[1] = 50 + Math.floor(random() * 900);
    u[7] = 15 + random() * 100; u[119] = sign;
    rotateCamera(u, random() * 6, random() * 2 - 1, random() * 6);
    const x0 = Math.floor(random() * u[0]), y0 = Math.floor(random() * u[1]);
    const r = { x0, y0, x1: Math.min(u[0], x0 + 1 + Math.floor(random() * 10)),
      y1: Math.min(u[1], y0 + 1 + Math.floor(random() * 10)) };
    for (const phase of phases) {
      u[107] = phase;
      const before = u.slice();
      const singleton = bound(u, r, { coveragePhases: [phase] });
      const union = bound(u, r, { coveragePhases: phases });
      const subset = bound(u, r, { coveragePhases: phase === 0 ? [0, 3] : [phase, 0] });
      assert.deepEqual(u, before);
      for (let y = y0; y < r.y1; y++) for (let x = x0; x < r.x1; x++) {
        const ray = scalarRay(u, x, y, phase);
        encloses(singleton, ray); encloses(union, ray); encloses(subset, ray);
      }
    }
  }
});

test('default remains center-only and declared phases expand rather than erase jitter', () => {
  const u = camera(), r = { x0: 400, y0: 300, x1: 401, y1: 301 };
  assert.deepEqual(bound(u, r), bound(u, r, { coveragePhases: [0] }));
  const center = bound(u, r);
  const union = bound(u, r, { coveragePhases: phases });
  for (const phase of phases.slice(1)) {
    u[107] = phase;
    assert.throws(() => bound(u, r), /unjittered/);
    const ray = scalarRay(u, 400, 300, phase);
    encloses(union, ray);
    assert.ok(ray.some((v, i) => v < center[i][0] || v > center[i][1]));
  }
  assert.deepEqual(bound(u, r, { coveragePhases: phases.slice().reverse() }), union);
});

test('phase lists and selected integer phase fail closed', () => {
  const u = camera();
  for (const coveragePhases of [null, 0, [], [0, 0], [-1], [5], [.5], [NaN], ['0'], [0, 1, 2, 3, 4, 0], Array(1)])
    assert.throws(() => bound(u, rectangle, { coveragePhases }), /coverage phases/);
  assert.throws(() => bound(u, rectangle, { coveragePhases: [1, 2] }), /selected coverage phase/);
  for (const selected of [-1, .5, 5, 1.00001]) {
    u[107] = selected;
    assert.throws(() => bound(u, rectangle, { coveragePhases: phases }), /selected coverage phase/);
  }
  u[107] = 2;
  assert.throws(() => bound(u, rectangle, { coveragePhases: [0, 1, 3, 4] }), /selected coverage phase/);
});

test('nonzero declared phases require exact Y sign even when selected phase is zero', () => {
  const u = camera();
  for (const sign of [0, .999999, -1.000001, 2]) {
    u[119] = sign;
    assert.ok(bound(u, rectangle));
    assert.throws(() => bound(u, rectangle, { coveragePhases: [0, 4] }), /Y sign/);
  }
});

test('dimensions, stereo, uniforms, FOV, padding and pixel rectangles are guarded', () => {
  for (const index of [0, 1]) for (const value of [0, -1, .5, 32769, Infinity]) {
    const u = camera(); u[index] = value;
    assert.throws(() => bound(u, rectangle), /camera/);
  }
  for (const value of [-1, 1, .5]) {
    const u = camera(); u[2] = value;
    assert.throws(() => bound(u, rectangle), /mono/);
  }
  for (const value of [0, 180, -1, NaN]) {
    const u = camera(); u[7] = value;
    assert.throws(() => bound(u, rectangle), /camera/);
  }
  for (const padding of [-1, .00101, Infinity, NaN])
    assert.throws(() => bound(camera(), rectangle, { padding }), /camera/);
  for (const u of [null, Array(124), camera().slice(1), new Float32Array(camera())])
    assert.throws(() => bound(u, rectangle), /camera/);
  const nonfinite = camera(); nonfinite[90] = NaN;
  assert.throws(() => bound(nonfinite, rectangle), /camera/);
  for (const r of [null, {}, { ...rectangle, x0: -.5 }, { ...rectangle, y0: -1 },
    { ...rectangle, x1: 801 }, { ...rectangle, y1: 601 }, { ...rectangle, x1: 300 },
    { ...rectangle, y1: 200 }, { ...rectangle, x0: 300.5 }])
    assert.throws(() => bound(camera(), r), /rectangle/);
});

test('axes normalize as before; malformed bases reject and uncertain cones stay nullable', () => {
  const u = camera(), expected = bound(u, rectangle);
  u[74] *= 3; u[76] *= 2; u[81] *= 4;
  assert.deepEqual(bound(u, rectangle), expected);
  const padded = bound(u, rectangle, { padding: .001 });
  for (let i = 0; i < 3; i++) {
    assert.ok(padded[i][0] <= expected[i][0] - .001);
    assert.ok(padded[i][1] >= expected[i][1] + .001);
  }
  for (const start of [72, 76, 80]) {
    const bad = camera(); bad.splice(start, 3, 0, 0, 0);
    assert.throws(() => bound(bad, rectangle), /basis/);
  }
  const skew = camera(); skew[78] = .1;
  assert.throws(() => bound(skew, rectangle), /orthogonal/);
  const wide = camera(); wide[7] = 179;
  rotateCamera(wide, .7, .5, .8);
  assert.equal(bound(wide, { x0: 0, y0: 0, x1: 800, y1: 600 }, { coveragePhases: phases }), null);
});
