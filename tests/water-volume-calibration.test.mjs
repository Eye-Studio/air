import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrateLiquidSurfaceVolume } from '../engine/water/volume-calibration.mjs';
import { encloseLiquidVisibleVolume as sharedOracle } from '../engine/water/surface-volume.mjs';
import { encloseLiquidVisibleVolume as nativeOracle } from '../native/tools/liquid-visible-volume.mjs';

// A 3x3x3 tent: zero boundary, one center. Eight octants have XYZ product >iso.
function tent() {
  const field = new Float32Array(32 + 27 * 4);
  field.set([1, 1, 3, 3, 3, 0]); field.set([1, 1, 1], 12);
  field[32 + 13 * 4] = 1;
  return field;
}

test('volume calibration encloses analytic tent volume without changing nodes or caller iso', () => {
  assert.equal(nativeOracle, sharedOracle);
  const field = tent(), before = new Float32Array(field);
  const iso = .5, log = Math.log(iso), volume = 8 * (1 - iso * (1 - log + log * log / 2));
  const report = calibrateLiquidSurfaceVolume(field, { targetVolumeM3: volume,
    absoluteToleranceM3: .01, oracle: { maxRefinements: 100000, maxFrontier: 1000000 } });
  assert.equal(report.accepted, true);
  assert.ok(report.lowerVolumeM3 >= volume - .01 && report.upperVolumeM3 <= volume + .01);
  assert.ok(report.isoLevel > report.boundaryMaximum);
  assert.deepEqual(field, before);
});

test('uncertain or exhausted oracle cannot be accepted by a point volume estimate', () => {
  const report = calibrateLiquidSurfaceVolume(tent(), { targetVolumeM3: 1,
    absoluteToleranceM3: .001, oracle: { maxRefinements: 1, maxFrontier: 1000 } });
  assert.equal(report.accepted, false);
  assert.equal(report.reason, 'volume-uncertainty');
});

test('closed-domain capacity cannot be bypassed by a lower leaking threshold', () => {
  const field = tent();
  const r = calibrateLiquidSurfaceVolume(field, { targetVolumeM3: 9, absoluteToleranceM3: .1 });
  assert.equal(r.accepted, false);
  assert.equal(r.reason, 'closed-domain-capacity');
  const flat = tent(); flat.fill(1, 32);
  assert.equal(calibrateLiquidSurfaceVolume(flat, { targetVolumeM3: 1, absoluteToleranceM3: .1 }).reason, 'no-closed-surface');
});

test('invalid targets, extents and coordinates reject before successful calibration', () => {
  for (const options of [{ targetVolumeM3: 0, absoluteToleranceM3: .1 },
    { targetVolumeM3: 1, absoluteToleranceM3: 1 }, { targetVolumeM3: 1, absoluteToleranceM3: .1, maxIterations: 0 }]) {
    assert.throws(() => calibrateLiquidSurfaceVolume(tent(), options), RangeError);
  }
  const bad = tent(); bad[12] = 0;
  assert.throws(() => calibrateLiquidSurfaceVolume(bad, { targetVolumeM3: 1, absoluteToleranceM3: .1 }), /spacing/);
  assert.throws(() => calibrateLiquidSurfaceVolume(new Float32Array(32), { targetVolumeM3: 1, absoluteToleranceM3: .1 }), /extent/);
});

test('calibration reports iteration limits rather than returning the last estimate as accepted', () => {
  const report = calibrateLiquidSurfaceVolume(tent(), { targetVolumeM3: 2,
    absoluteToleranceM3: .05, maxIterations: 1 });
  assert.equal(report.accepted, false);
  assert.equal(report.reason, 'iterations');
  assert.equal(report.evaluations, 3);
});

test('work-limited bounds can certify a wider mass window without claiming oracle convergence', () => {
  const r = calibrateLiquidSurfaceVolume(tent(), { targetVolumeM3: 5,
    absoluteToleranceM3: 4.5, oracle: { maxRefinements: 8, maxFrontier: 1000 } });
  assert.equal(r.accepted, true);
  assert.equal(r.converged, false);
  assert.equal(r.limitedReason, 'refinements');
  assert.ok(r.lowerVolumeM3 >= .5 && r.upperVolumeM3 <= 9.5);
});

test('acceptance endpoints round inward rather than broadening the exact supplied mass window', () => {
  const r = calibrateLiquidSurfaceVolume(tent(), { targetVolumeM3: 5,
    absoluteToleranceM3: 3.0000000000333418, oracle: { maxFrontier: 1000000 } });
  // Exact sum of supplied doubles is halfway between these adjacent doubles.
  assert.equal(r.acceptanceWindow[1], 8.00000000003334);
  if (r.accepted) assert.ok(r.upperVolumeM3 <= r.acceptanceWindow[1]);
});
