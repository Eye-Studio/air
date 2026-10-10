import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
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
    heightAndGradientAt: x => [heightAt(x), slope, 0], heightCurvatureBound: 0 });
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
    const path = waterSecondaryLaunchAdvance({ position: launch.position, direction, inWater: true,
      heightAndGradientAt: wave, heightCurvatureBound: 0.098 });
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

test('backward crossing outside the finite lake disk is refused', () => {
  const launch = waterSecondaryLaunch({ interfacePos: [209.99999, 0, 0], inWater: true });
  const path = waterSecondaryLaunchAdvance({ position: launch.position,
    direction: [-Math.sqrt(1 - 0.01 ** 2), -0.01, 0], inWater: true, lakeRadius: 210 });
  assert.equal(launch.valid, true);
  assert.equal(path.valid, false);
});

test('production storm spectrum cannot admit a later crossing over an air interval', () => {
  const context = { window: {} };
  for (const file of ['engine/water/wave-model.js', 'shaders/webgpu/ray-water.js']) {
    vm.runInNewContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
  }
  const { sampleWaves } = context.window.EngineWaterSurfaceReference;
  const model = context.window.EngineWaterWaveModel;
  const wave = (x, z) => {
    const s = sampleWaves({ x, z, time: 12.5, storm: 1, windSpeed: 12 });
    return [s.height, s.dx, s.dz];
  };
  const localOf = ([x, y, z]) => [x, y - 6371000, z];
  const launch = waterSecondaryLaunch({ interfacePos: [0, 6371000 + wave(0, -30)[0], -30],
    inWater: true, localOf, heightAt: (x, z) => wave(x, z)[0] });
  const direction = [Math.sqrt(1 - 0.11 ** 2), -0.11, 0];
  const args = { position: launch.position, direction, inWater: true, localOf, heightAndGradientAt: wave,
    heightCurvatureBound: model.CURVATURE_BOUND_COEFF * model.waveEnergy(1, 12), lakeRadius: 210 };
  assert.equal(launch.valid, true);
  assert.equal(waterSecondaryLaunchAdvance(args).valid, false);
  assert.equal(waterSecondaryLaunchAdvance({ ...args, heightCurvatureBound: undefined }).valid, false);
});

test('rotated frame accounts flat travel without world-up assumptions', () => {
  const q = Math.SQRT1_2;
  const localOf = ([x, y, z]) => [q * (x - y), q * (x + y), z];
  const direction = [-q, -q, 0];
  const launch = waterSecondaryLaunch({ interfacePos: [q * 0.0002, q * 0.0002, 0],
    inWater: true, up: [q, q, 0], localOf });
  const path = waterSecondaryLaunchAdvance({ position: launch.position, direction, inWater: true,
    localOf, localDirectionOf: localOf });
  assert.equal(launch.valid && path.valid, true);
  assert.ok(Math.abs(path.waterAdvanceM + localOf(launch.position)[1]) < 1e-10);
});

test('both production paths use checked travel, never approximate interface displacement', () => {
  const source = createWaterSecondaryGeometryWGSL();
  assert.equal((source.match(/let pathLaunch = waterSecondaryLaunchAdvance\(ro, rd, inWater\)/g) || []).length, 2);
  assert.equal((source.match(/if \(pathLaunch.y < 0.5\)/g) || []).length, 2);
  assert.equal(source.includes('let advance = waterSecondaryAdvance(ro, interfacePos, rd)'), false);
});
