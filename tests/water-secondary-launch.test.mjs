import test from 'node:test';
import assert from 'node:assert/strict';
import { waterSecondaryLaunch, createWaterSecondaryGeometryWGSL } from '../shaders/webgpu/water-secondary-geometry.mjs';

test('launch corrects both signs of accepted interface error into the requested medium', () => {
  for (const error of [-0.0005, -0.0002, 0, 0.0002, 0.0005]) {
    for (const inWater of [false, true]) {
      const result = waterSecondaryLaunch({ interfacePos: [3, error, -4], inWater });
      assert.equal(result.valid, true);
      assert.ok(inWater ? result.position[1] < 0 : result.position[1] > 0);
      assert.equal(result.position[0], 3);
      assert.equal(result.position[2], -4);
    }
  }
});

test('representable outward displacement survives an unrepresentable directional bias', () => {
  for (const height of [-6371000, -1024, -1, 0, 1, 1024, 6371000]) {
    for (const inWater of [false, true]) {
      const result = waterSecondaryLaunch({ interfacePos: [0, height, 0], inWater, heightAt: () => height });
      assert.equal(result.valid, true);
      assert.ok(inWater ? result.position[1] < height : result.position[1] > height);
    }
  }
});

test('nonhorizontal moving height-field keeps the actual sign under rotated up', () => {
  const q = Math.SQRT1_2;
  const up = [q, q, 0];
  const localOf = ([x, y, z]) => [q * (x - y), q * (x + y), z];
  const heightAt = (x, z) => Math.fround(0.8 * Math.sin(x * 0.7) + 0.4 * Math.cos(z * 0.3));
  for (let x = -100; x <= 100; x += 5) {
    for (const inWater of [false, true]) {
      const y = heightAt(x, 13) + 0.0002;
      const result = waterSecondaryLaunch({ interfacePos: [q * (x + y), q * (y - x), 13], up, localOf, heightAt, inWater });
      assert.equal(result.valid, true);
      const local = localOf(result.position).map(Math.fround);
      const residual = Math.fround(local[1] - heightAt(local[0], local[2]));
      assert.ok(inWater ? residual < 0 : residual > 0);
    }
  }
});

test('invalid field evaluation is refused instead of receiving a sky origin', () => {
  assert.equal(waterSecondaryLaunch({ interfacePos: [0, 0, 0], inWater: false, heightAt: () => NaN }).valid, false);
  assert.throws(() => waterSecondaryLaunch({ interfacePos: [0, NaN, 0], inWater: true }), /finite interface/);
});

test('actual generated initial and child routes share the checked launch before tracing', () => {
  const source = createWaterSecondaryGeometryWGSL();
  assert.equal((source.match(/let launch = waterSecondaryLaunch\(interfacePos, inWater\)/g) || []).length, 2);
  assert.equal((source.match(/if \(launch.w < 0.5\)/g) || []).length, 2);
  assert.equal(source.includes('let ro = interfacePos + rd * WATER_SEC_BIAS'), false);
  assert.match(source, /side \* \(check.y - checkHeight\) > 0.0/);
  assert.match(source, /waterSecondaryNextFloat\(shifted.x, direction.x\)/);
});
