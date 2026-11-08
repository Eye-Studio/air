import test from 'node:test';
import assert from 'node:assert/strict';
import { planOpticalReactiveSupport as plan } from '../engine/render/optical-reactive-plan.mjs';

const bounds = (min, max) => ({ min, max });
const fixture = () => ({ camera: { position: [0, 0, 0], forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0],
  width: 321, height: 193, fov: 70, apertureDiameter: .08, focusDistance: 6, ySign: -1 },
  historyAvailable: true, sceneClearanceLowerBound: 2, dynamicBounds: [{ current: bounds([-.5, -.3, 4], [.7, .4, 5]),
    previous: bounds([-1, -.3, 4], [.2, .4, 5]) }], lights: [], receiverPlanes: [], planesComplete: true,
  features: { reflections: false, indirect: false, transmission: false, participatingMedia: false } });
const contains = (p, xy) => xy[0] < 0 || xy[1] < 0 || xy[0] >= 321 || xy[1] >= 193
  || p.rects.some(([a, b, c, d]) => xy[0] >= a && xy[1] >= b && xy[0] < c && xy[1] < d);
let state = 0x12345678;
const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
// Independent inverse camera: intersect the lens-to-object line with the
// spherical focal surface, then project that focus point through the pinhole.
function lensProject(p, c) {
  const angle = random() * 2 * Math.PI, radius = Math.sqrt(random()) * c.apertureDiameter / 2;
  const l = [Math.cos(angle) * radius, Math.sin(angle) * radius, 0];
  const d = p.map((x, i) => x - l[i]);
  const a = d.reduce((s, x) => s + x * x, 0), b = d.reduce((s, x, i) => s + x * l[i], 0);
  const cc = l[0] ** 2 + l[1] ** 2 - c.focusDistance ** 2;
  const t = (-b + Math.sqrt(b * b - a * cc)) / a;
  const q = l.map((x, i) => x + t * d[i]), f = c.height / Math.tan(c.fov * Math.PI / 360);
  return [c.width / 2 + f * q[0] / q[2], c.height / 2 - f * q[1] / q[2]];
}

test('fresh packet, frozen metadata, no dynamic transport and exact coarse tile union', () => {
  const input = fixture(), before = structuredClone(input), p = plan(input);
  assert.equal(p.global, false); assert.equal(p.flags, 26);
  assert.ok(Object.isFrozen(p) && Object.isFrozen(p.rects) && p.rects.every(Object.isFrozen));
  assert.deepEqual([...new Uint32Array(p.frameBytes.buffer)], [0, 0, 321, 193, ...p.radii, 26, 41 * 25]);
  assert.equal(p.rectCount, p.rects.length); assert.deepEqual(p.tileSize, [41, 25]);
  for (let y = 0; y < 25; y++) for (let x = 0; x < 41; x++) {
    const expected = p.rects.some(([a, b, c, d]) => a < (x + 1) * 8 && c > x * 8 && b < (y + 1) * 8 && d > y * 8);
    assert.equal(p.tileBytes[y * 41 + x], +expected);
  }
  p.frameBytes.fill(255); p.rectBytes.fill(255); p.tileBytes.fill(5);
  assert.deepEqual(input, before); const again = plan(input); assert.equal(again.tileBytes.includes(5), false);
  input.dynamicBounds.length = 0; input.features.indirect = true; input.features.reflections = true;
  input.previousCamera = structuredClone(input.camera);
  input.planesComplete = false; const empty = plan(input);
  assert.equal(empty.flags, 16); assert.equal(empty.rectCount, 0); assert.ok(empty.tileBytes.every(v => v === 0));
  assert.ok(empty.radii.every(v => v >= 2));
});

test('specular view changes seed reflection without casters; stationary pose and matte motion do not', () => {
  const input = fixture(); input.dynamicBounds = []; input.features.reflections = true;
  const stationary = structuredClone(input.camera); input.previousCamera = stationary;
  assert.equal(plan(input).flags, 16);
  for (const key of ['position', 'forward', 'right', 'up']) {
    const changed = structuredClone(stationary);
    if (key === 'position') changed.position[0] += .1;
    else if (key === 'forward') changed.forward = [0, .1, Math.sqrt(.99)];
    else if (key === 'right') changed.right = [Math.sqrt(.99), .1, 0];
    else changed.up = [.1, Math.sqrt(.99), 0];
    input.previousCamera = changed;
    const p = plan(input); assert.equal(p.flags, 20); assert.equal(p.global, false);
    assert.equal(p.rectCount, 0); assert.ok(p.tileBytes.every(v => v === 0));
    assert.equal(new Uint32Array(p.frameBytes.buffer)[6], 20);
    input.features.reflections = false; assert.equal(plan(input).flags, 16);
    input.features.reflections = true;
  }
  delete input.previousCamera; assert.equal(plan(input).flags, 20);
  input.previousCamera = null; assert.equal(plan(input).flags, 20);
  input.previousCamera = structuredClone(stationary);
  // Only physical pose participates here; optics/scene cuts are separate epochs.
  input.previousCamera.focusDistance = 7; assert.equal(plan(input).flags, 16);
  input.dynamicBounds = fixture().dynamicBounds; assert.equal(plan(input).flags, 30);
});

test('previous pose vectors are copied and all validated even when position already differs', () => {
  for (const previousCamera of [false, 0, 'unknown', [], {}, new Float32Array(12)])
    assert.throws(() => plan({ ...fixture(), previousCamera }), /previous camera/);
  for (const key of ['position', 'forward', 'right', 'up']) {
    const input = fixture(); input.previousCamera = structuredClone(input.camera);
    input.previousCamera.position[0] = .1;
    delete input.previousCamera[key][1];
    assert.throws(() => plan(input), /previous camera/);
  }
  const input = fixture(); input.previousCamera = structuredClone(input.camera);
  const before = structuredClone(input); const p = plan(input);
  assert.deepEqual(input, before); input.previousCamera.position[0] = 1;
  assert.equal(p.flags, 26);
});

test('missing submitted history forces FULL, strict feature keys and view-dependent media fail closed', () => {
  const input = fixture(); input.dynamicBounds = []; input.historyAvailable = false;
  const p = plan(input); assert.equal(p.global, true); assert.equal(p.flags, 1);
  assert.ok(p.reasons.includes('missing-submitted-guides')); assert.deepEqual(p.radii, [0, 0]);
  assert.ok(p.tileBytes.every(v => v === 0));
  for (const value of [undefined, null, 0, 1, 'true'])
    assert.throws(() => plan({ ...fixture(), historyAvailable: value }));
  for (const key of ['transmission', 'participatingMedia']) {
    const x = fixture(); x.dynamicBounds = []; x.features[key] = true;
    assert.equal(plan(x).global, true, 'Unknown view must fail closed');
    x.previousCamera = structuredClone(x.camera); assert.equal(plan(x).global, false);
    x.previousCamera.position[0] = .1; assert.equal(plan(x).global, true);
  }
  for (const features of [{ ...input.features, extra: false }, Object.assign(Object.create(input.features), {}),
    { ...input.features, [Symbol('extra')]: false }, Object.values(input.features)])
    assert.throws(() => plan({ ...fixture(), features }));
});

test('random spherical-focus aperture projections of current and previous object points are covered', () => {
  const input = fixture(), p = plan(input); let checked = 0;
  for (const b of Object.values(input.dynamicBounds[0])) for (let i = 0; i < 2000; i++) {
    const point = b.min.map((v, k) => v + random() * (b.max[k] - v));
    assert.ok(contains(p, lensProject(point, input.camera))); checked++;
  }
  assert.equal(checked, 4000);
});

test('finite area-light shadow projections, including receiver contact and either plane side, are covered', () => {
  for (const sign of [1, -1]) {
    const input = fixture();
    input.dynamicBounds = [{ current: bounds([-.2, 0, 4], [.3, .6, 4.6]), previous: bounds([-.4, .1, 4], [.1, .8, 4.6]) }];
    input.lights = [bounds([-1, 2, 3], [1, 2.4, 4])];
    input.receiverPlanes = [{ normal: [0, sign, 0], constant: 0 }];
    const p = plan(input); assert.equal(p.global, false);
    for (const b of Object.values(input.dynamicBounds[0])) for (let i = 0; i < 1500; i++) {
      const point = b.min.map((v, k) => v + random() * (b.max[k] - v));
      const light = input.lights[0].min.map((v, k) => v + random() * (input.lights[0].max[k] - v));
      const t = light[1] / (light[1] - point[1]);
      const q = light.map((v, k) => v + t * (point[k] - v));
      assert.ok(contains(p, lensProject(q, input.camera)));
    }
  }
});

test('near-plane clipping and wholly behind/beyond light cases remain finite and local', () => {
  const input = fixture(); input.sceneClearanceLowerBound = .2;
  input.dynamicBounds = [{ current: bounds([-.01, -.01, -.1], [.01, .01, 4]), previous: bounds([-.01, -.01, -4], [.01, .01, -1]) }];
  let p = plan(input); assert.equal(p.global, false); assert.ok(p.rects.flat().every(Number.isFinite));
  input.lights = [bounds([-1, 2, 3], [1, 3, 4])]; input.receiverPlanes = [{ normal: [0, 1, 0], constant: 0 }];
  for (const y of [-3, 4]) {
    input.dynamicBounds = [{ current: bounds([0, y, 4], [.1, y + .1, 5]), previous: bounds([0, y, 4], [.1, y + .1, 5]) }];
    p = plan(input); assert.equal(p.global, false);
    const noLights = plan({ ...input, lights: [] }); assert.deepEqual(p.rects, noLights.rects);
  }
});

test('a crossing Lab fixture plane does not reset history for a caster outside every light segment', () => {
  const input = fixture();
  input.dynamicBounds = [{ current: bounds([-.5, 0, 4], [.5, 1.8, 5]),
    previous: bounds([-.6, 0, 4], [.4, 1.8, 5]) }];
  input.lights = [bounds([-12.025, 12.165, -16.025], [12.025, 12.215, -15.975])];
  input.receiverPlanes = [{ normal: [0, 1, 0], constant: -12.2 }];
  const result = plan(input);
  assert.equal(result.global, false);
  assert.deepEqual(result.rects, plan({ ...input, lights: [] }).rects);
  input.dynamicBounds[0].current = bounds([-.5, 12.18, 4], [.5, 12.21, 5]);
  assert.ok(plan(input).reasons.includes('light-crosses-receiver'), 'unresolved contact must still reset');
});

test('finite receiver domains bound unresolved light crossings and height overlap without weakening legacy FULL', () => {
  for (const light of [bounds([-2, -1, 2], [2, 1, 3]), bounds([-2, .2, 2], [2, .5, 3])]) {
    const input = fixture();
    input.lights = [light];
    input.dynamicBounds = [{ current: bounds([-.3, -.2, 3.5], [.3, .4, 5.5]),
      previous: bounds([-.4, -.2, 3.5], [.2, .4, 5.5]) }];
    const plane = { normal: [0, 1, 0], constant: 0 };
    input.receiverPlanes = [plane];
    assert.equal(plan(input).global, true, 'without finite domain uncertainty must stay FULL');
    const domain = bounds([-1, 0, 5], [1, 0, 6]);
    plane.bounds = domain;
    const before = structuredClone(input), result = plan(input);
    assert.equal(result.global, false); assert.deepEqual(input, before);
    for (let i = 0; i < 2000; i++) {
      const receiver = [-1 + random() * 2, 0, 5 + random()];
      assert.ok(contains(result, lensProject(receiver, input.camera)));
    }
    assert.ok(result.tileBytes.some(v => v === 0), 'finite receiver must not claim full-view coverage here');
    domain.min[0] = NaN; assert.throws(() => plan(input));
  }
});

test('unsafe geometry/transport and capacity limits use explicit FULL with zero dilation and zero tiles', () => {
  const changes = [
    x => { delete x.sceneClearanceLowerBound; }, x => { x.sceneClearanceLowerBound = NaN; },
    x => { x.sceneClearanceLowerBound = .04; }, x => { x.camera.focusDistance = .04; },
    x => { x.camera.apertureDiameter = 3; x.sceneClearanceLowerBound = 1.51; x.camera.width = 1000; x.camera.height = 1000; },
    x => { x.planesComplete = false; }, ...['indirect', 'transmission', 'participatingMedia'].map(k => x => { x.features[k] = true; }),
    x => { x.lights = [bounds([-1, -1, 3], [1, 1, 4])]; x.receiverPlanes = [{ normal: [0, 1, 0], constant: 0 }]; },
    x => { x.lights = [bounds([-1, .2, 3], [1, .5, 4])]; x.receiverPlanes = [{ normal: [0, 1, 0], constant: 0 }]; },
    x => { x.lights = [bounds([-1, .4, 3], [1, .4, 4])]; x.receiverPlanes = [{ normal: [0, 1, 0], constant: 0 }];
      x.dynamicBounds = [{ current: bounds([0, .4, 4], [.1, .4, 5]), previous: bounds([0, .4, 4], [.1, .4, 5]) }]; },
    x => { x.dynamicBounds = Array.from({ length: 32 }, () => structuredClone(x.dynamicBounds[0]));
      x.lights = Array.from({ length: 16 }, () => bounds([-1, 2, 3], [1, 3, 4]));
      x.receiverPlanes = Array.from({ length: 32 }, () => ({ normal: [0, 1, 0], constant: 0 })); },
  ];
  for (const change of changes) {
    const input = fixture(); change(input); const p = plan(input);
    assert.equal(p.global, true); assert.equal(p.flags & 1, 1); assert.deepEqual(p.radii, [0, 0]);
    assert.deepEqual(p.rects, [[0, 0, input.camera.width, input.camera.height]]); assert.ok(p.reasons.length); assert.ok(p.tileBytes.every(v => v === 0));
  }
  const x = fixture(); x.features.reflections = true; assert.equal(plan(x).flags, 30);
  x.planesComplete = false; assert.equal(plan(x).flags, 31);
});

test('rectangle limit falls back instead of dropping any receiver support', () => {
  const x = fixture(); x.dynamicBounds = Array.from({ length: 16 }, () => ({ current: bounds([0, .2, 4], [.1, .3, 5]), previous: bounds([0, .2, 4], [.1, .3, 5]) }));
  x.lights = Array.from({ length: 16 }, () => bounds([-1, 2, 4], [1, 3, 5]));
  x.receiverPlanes = [{ normal: [0, 1, 0], constant: 0 }];
  const p = plan(x); assert.equal(p.global, true); assert.ok(p.reasons.includes('rectangle-budget'));
});

test('malformed/sparse/unbounded inputs reject without mutating caller data', () => {
  const changes = [x => { x.camera.position = new Float32Array(3); }, x => { delete x.camera.forward[1]; },
    x => { x.camera.right = [2, 0, 0]; }, x => { x.camera.ySign = 1; }, x => { x.camera.fov = 180; },
    x => { x.camera.width = 16385; }, x => { x.camera.width = 4096; x.camera.height = 4096; },
    x => { delete x.dynamicBounds[0]; }, x => { x.dynamicBounds[0].current.min[0] = Infinity; },
    x => { x.dynamicBounds[0].previous.max[0] = -2; }, x => { x.dynamicBounds = Array(33).fill(x.dynamicBounds[0]); },
    x => { x.lights = Array(17).fill(bounds([0, 0, 0], [1, 1, 1])); }, x => { x.receiverPlanes = [{ normal: [0, 0, 0], constant: 0 }]; },
    x => { delete x.features.indirect; }, x => { x.planesComplete = 1; }];
  for (const change of changes) { const x = fixture(); change(x); assert.throws(() => plan(x)); }
});
