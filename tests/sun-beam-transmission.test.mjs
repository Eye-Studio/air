import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSunBeamTransmission } from '../engine/render/sun-beam-transmission.mjs';
import { createLocalFogVolume, localFogOpticalDepth } from '../engine/world/local-fog-volume.mjs';

const near = (actual, expected, tolerance = 1e-12) => assert.ok(Math.abs(actual - expected) <= tolerance,
  `${actual} != ${expected}`);
const viewAt = (camPos, renderOrigin = [0, 0, 0]) => ({ camPos, renderOrigin });
const beam = (volume, origin, sunDirection) => computeSunBeamTransmission({ volume, view: viewAt(origin), sunDirection });

test('inside beam integrates to ellipsoid exit with independent spherical polynomial oracle', () => {
  const radius = 20, volume = createLocalFogVolume({ radii: [radius, radius, radius], coreRadius: 0 });
  const result = beam(volume, [0, 0, 0], [0, 17, 0]);
  // Integral_0^R [1 - 3(t/R)^4 + 2(t/R)^6] dt = 24R/35.
  near(result.opticalDepth, volume.extinction * radius * 24 / 35);
  near(result.transmission, Math.exp(-volume.extinction * radius * 24 / 35));
  assert.ok(result.transmission > 0 && result.transmission < 1);
  assert.ok(Object.isFrozen(result));
});

test('outside views distinguish Sun rays through fog, away from fog and tangent to it', () => {
  const volume = createLocalFogVolume({ radii: [20, 20, 20], coreRadius: 0 });
  const inward = beam(volume, [100, 0, 0], [-1, 0, 0]);
  near(inward.opticalDepth, 2 * volume.extinction * 20 * 24 / 35);
  assert.deepEqual(beam(volume, [100, 0, 0], [1, 0, 0]), { opticalDepth: 0, transmission: 1 });
  assert.deepEqual(beam(volume, [-100, 20, 0], [1, 0, 0]), { opticalDepth: 0, transmission: 1 });
  assert.ok(beam(volume, [-100, 19, 0], [1, 0, 0]).transmission < 1);
  near(beam(volume, [200, 0, 0], [-1, 0, 0]).transmission, inward.transmission);
});

test('anisotropic rotated fog and matching world rays preserve optical depth', () => {
  const options = { radii: [80, 15, 120], coreRadius: .6 };
  const base = createLocalFogVolume(options);
  const axes = [[0, 0, 1], [0, 1, 0], [-1, 0, 0]], center = [6.4e6, -1e9, 2e9];
  const rotated = createLocalFogVolume({ ...options, axes, center });
  const rotate = v => [-v[2], v[1], v[0]];
  const origin = [-150, 4, 3], direction = [1, .05, .2];
  const expected = beam(base, origin, direction);
  const actual = computeSunBeamTransmission({ volume: rotated,
    view: viewAt(rotate(origin), center), sunDirection: rotate(direction) });
  near(actual.opticalDepth, expected.opticalDepth);
  near(actual.transmission, expected.transmission);
});

test('F64 anchor subtraction precedes sub-metre view offset addition at huge world centres', () => {
  const options = { radii: [10, 3, 20], coreRadius: .4 };
  const base = createLocalFogVolume(options), center = [1e16, -1e16, 1e16];
  const far = createLocalFogVolume({ ...options, center });
  const offset = [-4, .01, .125], sunDirection = [1, .07, .2];
  const expected = beam(base, offset, sunDirection);
  const actual = computeSunBeamTransmission({ volume: far,
    view: { renderOrigin: { x: center[0], y: center[1], z: center[2] },
      camPos: { x: offset[0], y: offset[1], z: offset[2] } },
    sunDirection: { x: 1, y: .07, z: .2 } });
  near(actual.opticalDepth, expected.opticalDepth);
  near(actual.transmission, expected.transmission);
  assert.equal(center[1] + offset[1], center[1], 'Control: naive world addition loses offset');
  const naive = beam(base, offset.map((v, i) => (center[i] + v) - center[i]), sunDirection);
  assert.ok(Math.abs(naive.opticalDepth - expected.opticalDepth) > 1e-5);
});

test('zero fog is identity; inputs remain unchanged and separate views are independent', () => {
  const view = viewAt([1, 2, 3]), sunDirection = [0, 1, 0];
  assert.deepEqual(computeSunBeamTransmission({ view, sunDirection }), { opticalDepth: 0, transmission: 1 });
  const volume = createLocalFogVolume(), before = JSON.stringify({ volume, view, sunDirection });
  const a = computeSunBeamTransmission({ volume, view, sunDirection });
  const b = beam(volume, [0, 100, 0], [0, 1, 0]);
  assert.ok(a.transmission < 1); assert.equal(b.transmission, 1);
  assert.equal(JSON.stringify({ volume, view, sunDirection }), before);
});

test('oblique beams match existing analytic integral over a guaranteed full segment', () => {
  const volume = createLocalFogVolume({ center: [100, -200, 300], radii: [80, 25, 120] });
  for (const origin of [[-30, -196, 310], [100, -200, 300], [100, -180, 300]]) {
    const raw = [1, .1, .3], norm = Math.hypot(...raw), direction = raw.map(x => x / norm);
    const result = beam(volume, origin, raw);
    near(result.opticalDepth, localFogOpticalDepth(volume, origin, direction, 10000));
    near(result.transmission, Math.exp(-result.opticalDepth));
  }
});

test('strict invalid input and distance-domain admission never silently clears fog', () => {
  const defaults = { volume: createLocalFogVolume(), view: viewAt([0, 0, 0]), sunDirection: [0, 1, 0] };
  for (const patch of [
    { view: null }, { view: viewAt([0, NaN, 0]) }, { view: { renderOrigin: [0, , 0] } },
    { sunDirection: [0, 0, 0] }, { sunDirection: [0, Infinity, 0] }, { sunDirection: [1e-20, 0, 0] },
    { volume: {} }, { volume: { ...defaults.volume, extinction: -1 } },
    { volume: { ...defaults.volume, radii: [0, 1, 1] } },
    { view: viewAt([1e10, 0, 0]) },
  ]) assert.throws(() => computeSunBeamTransmission({ ...defaults, ...patch }));
});
