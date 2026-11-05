import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applyPointSmallAngle, POINT_SMALL_ANGLE_WGSL, pointSmallAngleCpu } from '../tools/point-small-angle-candidate.mjs';

test('candidate changes exactly the two pinned point-coordinate calls and restores the whole source', async () => {
  const l = await loadRayTransport('specular'), range = l.window.EngineWgslModuleSelector.functionRange;
  const source = l.ray.createPointHeightFieldWGSL(), candidate = applyPointSmallAngle(source, range);
  assert.equal(candidate.split('pointHeightSmallAngle(').length, 4);
  assert.equal(candidate.replace(POINT_SMALL_ANGLE_WGSL, '').replaceAll('pointHeightSmallAngle(', 'atan2('), source);
  assert.throws(() => applyPointSmallAngle(candidate, range));
  assert.throws(() => applyPointSmallAngle(source.replace('let s = frame.projection.x;', 'let s = frame.projection.x + 0.0;'), range), /drift/);
  assert.throws(() => applyPointSmallAngle(source, () => null));
});

test('f32 arithmetic screen covers signed small angles, exponent ranges and guard edges', () => {
  let count = 0, maximumError = 0;
  for (const exponent of [-60, -40, -1, 0, 20, 40, 60]) {
    const x = 2 ** exponent;
    for (let i = -2048; i <= 2048; i++) {
      const y = Math.fround(x * i / 65536), result = pointSmallAngleCpu(y, x);
      assert.ok(result.eligible);
      const error = Math.abs(result.value - Math.atan2(y, x));
      assert.ok(error <= result.allowance, `${x}/${y}: ${error} > ${result.allowance}`);
      maximumError = Math.max(maximumError, error); count++;
    }
  }
  assert.equal(count, 28679); assert.ok(maximumError < 4e-9);
  assert.ok(Object.is(pointSmallAngleCpu(-0, 1).value, -0));
});

test('outside guarded domains the original intrinsic remains the fallback', () => {
  for (const [y, x] of [[1, 1], [1, -1], [1, 0], [0, 2 ** -61], [0, 2 ** 61],
    [1, Infinity], [Infinity, 1], [2 ** -140, 1], [NaN, 1]]) {
    const result = pointSmallAngleCpu(y, x);
    assert.equal(result.eligible, false);
    assert.ok(Object.is(result.value, Math.atan2(Math.fround(y), Math.fround(x))));
  }
  assert.match(POINT_SMALL_ANGLE_WGSL, /return atan2\(y, x\);/);
});

test('normal transitions, non-power denominators and adjacent guard floats are explicit', () => {
  const data = new DataView(new ArrayBuffer(4));
  const neighbour = (value, delta) => { data.setFloat32(0, value); data.setUint32(0, data.getUint32(0) + delta); return data.getFloat32(0); };
  assert.equal(pointSmallAngleCpu(neighbour(2 ** -126, -1), 1).eligible, false);
  assert.equal(pointSmallAngleCpu(2 ** -126, 2 ** 60).eligible, true);
  assert.equal(pointSmallAngleCpu(0, neighbour(2 ** -60, -1)).eligible, false);
  assert.equal(pointSmallAngleCpu(0, neighbour(2 ** 60, 1)).eligible, false);
  for (const x of [Math.fround(1.3), Math.fround(37.123), Math.fround(2 ** -60 * 1.123), Math.fround(2 ** 60 * .7)]) {
    const boundary = Math.fround(x / 32);
    assert.equal(pointSmallAngleCpu(boundary, x).eligible, true);
    assert.equal(pointSmallAngleCpu(neighbour(boundary, 1), x).eligible, false);
    assert.equal(pointSmallAngleCpu(-neighbour(boundary, 1), x).eligible, false);
    for (let i = 0; i < 4096; i++) {
      const ratio = ((Math.imul(i + 1, 2654435761) >>> 0) / 2 ** 32 - .5) / 16;
      const y = Math.fround(x * ratio), result = pointSmallAngleCpu(y, x);
      assert.ok(result.eligible);
      assert.ok(Math.abs(result.value - Math.atan2(y, x)) <= result.allowance);
    }
  }
});
