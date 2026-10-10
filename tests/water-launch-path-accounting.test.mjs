import test from 'node:test';
import assert from 'node:assert/strict';
import { waterSecondaryLaunch, waterSecondaryLaunchAdvance, createWaterSecondaryGeometryWGSL } from '../shaders/webgpu/water-secondary-geometry.mjs';

test('root correction is not absorption travel, including grazing launch', () => {
  for (const error of [-0.0002, 0.0002]) {
    for (const mu of [1, 0.01]) {
      const direction = [Math.sqrt(1 - mu * mu), -mu, 0];
      const launch = waterSecondaryLaunch({ interfacePos: [0, error, 0], inWater: true });
      const path = waterSecondaryLaunchAdvance({ position: launch.position, direction, inWater: true });
      assert.equal(launch.valid && path.valid, true);
      const bottomT = (launch.position[1] + 1) / mu;
      assert.ok(Math.abs(bottomT + path.waterAdvanceM - 1 / mu) < 1e-10);
      assert.ok(Math.abs(path.waterAdvanceM + launch.position[1] / mu) < 1e-10);
    }
  }
});

test('skipped path follows the actual launched ray across a sloped surface', () => {
  const slope = 0.3;
  const direction = [0.8, -0.6, 0];
  const heightAt = x => slope * x;
  const launch = waterSecondaryLaunch({ interfacePos: [2, heightAt(2) + 0.0002, 0], inWater: true, heightAt });
  const path = waterSecondaryLaunchAdvance({ position: launch.position, direction, inWater: true,
    heightAndGradientAt: x => [heightAt(x), slope, 0] });
  assert.equal(path.valid, true);
  const residual = launch.position[1] - slope * launch.position[0];
  assert.ok(Math.abs(path.waterAdvanceM - residual / (direction[1] - slope * direction[0])) < 1e-10);
});

test('air preserves prior water path; unsupported tangency does not fabricate distance', () => {
  assert.deepEqual(waterSecondaryLaunchAdvance({ inWater: false }), { waterAdvanceM: 0, valid: true });
  assert.equal(waterSecondaryLaunchAdvance({ position: [0, -0.00001, 0], direction: [1, 0, 0], inWater: true }).valid, false);
  assert.equal(waterSecondaryLaunchAdvance({ position: [0, -0.00001, 0], direction: [0, -1, 0], inWater: true,
    heightAndGradientAt: () => [NaN, 0, 0] }).valid, false);
});

test('curved wave travel agrees with an independent backward bisection', () => {
  const heightAt = x => 0.2 * Math.sin(x * 0.7);
  const wave = x => [heightAt(x), 0.14 * Math.cos(x * 0.7), 0];
  for (const x of [-12, -3, 0, 4, 19]) {
    const direction = [0.8, -0.6, 0];
    const launch = waterSecondaryLaunch({ interfacePos: [x, heightAt(x) + 0.0002, 0], inWater: true, heightAt });
    const path = waterSecondaryLaunchAdvance({ position: launch.position, direction, inWater: true, heightAndGradientAt: wave });
    assert.equal(launch.valid && path.valid, true);
    const residual = t => launch.position[1] - direction[1] * t - heightAt(launch.position[0] - direction[0] * t);
    let lo = 0, hi = 0.01;
    assert.ok(residual(lo) < 0 && residual(hi) > 0);
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (residual(mid) < 0) lo = mid; else hi = mid;
    }
    assert.ok(Math.abs(path.waterAdvanceM - (lo + hi) / 2) <= 1e-6);
  }
});

test('both production paths use checked travel, never approximate interface displacement', () => {
  const source = createWaterSecondaryGeometryWGSL();
  assert.equal((source.match(/let pathLaunch = waterSecondaryLaunchAdvance\(ro, rd, inWater\)/g) || []).length, 2);
  assert.equal((source.match(/if \(pathLaunch.y < 0.5\)/g) || []).length, 2);
  assert.equal(source.includes('let advance = waterSecondaryAdvance(ro, interfacePos, rd)'), false);
});
