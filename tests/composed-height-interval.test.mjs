import test from 'node:test';
import assert from 'node:assert/strict';
import {
  composeHeightInterval, intervalAdd, intervalSub, intervalMul,
  nextDown, nextUp, outwardF32,
} from '../tools/composed-height-interval.mjs';

const fixture = (patch = {}) => ({
  version: 4, parent: [-30, 80], actor: [-120, 60], camera: [-70, 140],
  actorWeight: [0, 1], cameraWeight: [0, 1], actorMask: [0, 1], ...patch,
});
const encloses = ([lo, hi], value) => assert.ok(lo <= value && value <= hi,
  `${value} outside [${lo}, ${hi}]`);
const bits = value => {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value);
  return view.getUint32(0);
};

test('v1/v2 parent-only, v3 actor blend, and explicit QA limits', () => {
  for (const version of [1, 2]) {
    const result = composeHeightInterval({ version, parent: [-5, 9] });
    assert.deepEqual(result.f64, [-5, 9]);
    assert.deepEqual(result.f32, [-5, 9]);
    assert.equal(result.inferredExclusivity, false);
    assert.equal(result.portableWgslCertificate, false);
    assert.equal(result.mappingCertificate, false);
  }
  const result = composeHeightInterval({ version: 3, parent: [-10, -10],
    actor: [10, 10], actorWeight: [0.25, 0.25] });
  encloses(result.f64, -5);
  assert.ok(result.f64[1] < 0);
});

test('v3 full weight intervals stay in the source convex hull with only roundoff', () => {
  for (const [parent, actor] of [
    [[150, 180], [160, 170]], [[-180, -150], [-170, -160]],
    [[-180, 150], [-160, 170]], [[0.1, 0.2], [0.3, 0.4]],
  ]) {
    const result = composeHeightInterval({ version: 3, parent, actor, actorWeight: [0, 1] });
    const hull = [Math.min(parent[0], actor[0]), Math.max(parent[1], actor[1])];
    assert.ok(result.f64[0] >= nextDown(hull[0]));
    assert.ok(result.f64[1] <= nextUp(hull[1]));
    assert.deepEqual(result.f64, hull);
    assert.deepEqual(result.f32, outwardF32(hull));
  }
});

test('v3 endpoint-hull bounds enclose sampled source and weight interiors', () => {
  for (const [parent, actor] of [
    [[150, 180], [160, 170]], [[-180, -150], [-170, -160]],
    [[-180, 150], [-160, 170]], [[0.1, 0.2], [0.3, 0.4]],
  ]) {
    for (const actorWeight of [[0, 1], [0.1, 0.9], [0.25, 0.75], [0.3, 0.3]]) {
      const result = composeHeightInterval({ version: 3, parent, actor, actorWeight });
      const scale = Math.max(...parent.map(Math.abs), ...actor.map(Math.abs));
      const roundoff = 16 * Number.EPSILON * scale;
      const corners = actorWeight.flatMap(w => parent.flatMap(p => actor.map(a => p * (1 - w) + a * w)));
      assert.ok(result.f64[0] >= Math.min(...corners) - roundoff);
      assert.ok(result.f64[1] <= Math.max(...corners) + roundoff);
      for (let pi = 0; pi <= 4; pi++) for (let ai = 0; ai <= 4; ai++)
        for (let wi = 0; wi <= 64; wi++) {
          const p = parent[0] + (parent[1] - parent[0]) * pi / 4;
          const a = actor[0] + (actor[1] - actor[0]) * ai / 4;
          const w = actorWeight[0] + (actorWeight[1] - actorWeight[0]) * wi / 64;
          const h = p * (1 - w) + a * w;
          encloses(result.f64, h);
          encloses(result.f32, h);
        }
    }
  }
});

test('nonconvex v4 escapes raw source union in both directions', () => {
  for (const sign of [-1, 1]) {
    for (const w of [0.75, 1]) {
      const result = composeHeightInterval(fixture({ parent: [0, 0], actor: [10 * sign, 10 * sign],
        camera: [10 * sign, 10 * sign], actorWeight: [w, w], cameraWeight: [w, w], actorMask: [1, 1] }));
      encloses(result.f64, 20 * w * sign);
      encloses(result.f32, 20 * w * sign);
      assert.equal(result.inferredExclusivity, false);
    }
  }
});

test('sampled height extrema/interiors and independent weight interiors retain correlated parent', () => {
  const input = fixture({ actorWeight: [0.1, 0.9], cameraWeight: [0.2, 0.8], actorMask: [0.15, 0.95] });
  const result = composeHeightInterval(input);
  const samples = ([lo, hi]) => [lo, lo + (hi - lo) * 0.31, (lo + hi) / 2, hi];
  for (const p of samples(input.parent)) for (const a of samples(input.actor))
    for (const c of samples(input.camera)) for (const wa of samples(input.actorWeight))
      for (const wc of samples(input.cameraWeight)) for (const mask of samples(input.actorMask)) {
        const h = p * (1 - wa) + a * wa + (c - p) * wc * mask;
        encloses(result.f64, h);
        encloses(result.f32, h);
      }
  // The SAME parent participates in both terms, including a negative coefficient.
  const correlated = composeHeightInterval(fixture({ parent: [-100, 100], actor: [0, 0],
    camera: [0, 0], actorWeight: [1, 1], cameraWeight: [1, 1], actorMask: [1, 1] }));
  encloses(correlated.f64, -100);
  encloses(correlated.f64, 100);
});

test('zero gates are exact but do not excuse missing or invalid sources', () => {
  const input = fixture({ actorWeight: [0, 0], cameraWeight: [0, 0] });
  assert.deepEqual(composeHeightInterval(input).f64, input.parent);
  assert.deepEqual(composeHeightInterval({ ...input, cameraWeight: [1, 1], actorMask: [0, 0] }).f64, input.parent);
  assert.throws(() => composeHeightInterval({ ...input, camera: undefined }));
  assert.throws(() => composeHeightInterval({ ...input, actor: [NaN, 0] }));
});

test('malformed numeric inputs, weights, versions and inferred exclusivity fail closed', () => {
  for (const bad of [undefined, null, [], [1], [1, 2, 3], [2, 1], ['0', 1],
    [NaN, 1], [0, Infinity], [-Infinity, 0], [false, 1], new Float64Array([0, 1])]) {
    for (const key of ['parent', 'actor', 'camera', 'actorWeight', 'cameraWeight', 'actorMask']) {
      assert.throws(() => composeHeightInterval(fixture({ [key]: bad })));
    }
  }
  for (const key of ['actorWeight', 'cameraWeight', 'actorMask']) {
    for (const bad of [[-Number.MIN_VALUE, 1], [0, nextUp(1)]]) {
      assert.throws(() => composeHeightInterval(fixture({ [key]: bad })));
    }
  }
  for (const version of [0, 5, '4', NaN, null]) assert.throws(() => composeHeightInterval(fixture({ version })));
  assert.throws(() => composeHeightInterval(fixture({ exclusive: true })));
});

test('safe F64 operations enclose negative products, cancellation and underflow', () => {
  const product = intervalMul([-3, 2], [-5, 7]);
  encloses(product, -21); encloses(product, 14); encloses(product, 15);
  encloses(intervalAdd([0.1, 0.1], [0.2, 0.2]), 0.3);
  // Exact real sums lie strictly above/below 1, although nearest F64 is 1.
  assert.ok(intervalAdd([1, 1], [2 ** -54, 2 ** -54])[1] > 1);
  assert.ok(intervalSub([1, 1], [2 ** -55, 2 ** -55])[0] < 1);
  encloses(intervalSub([1, 1], [1, 1]), 0);
  const tiny = intervalMul([Number.MIN_VALUE, Number.MIN_VALUE], [0.5, 0.5]);
  assert.ok(tiny[0] <= 0 && tiny[1] >= Number.MIN_VALUE);
  assert.deepEqual(intervalMul([0, 0], [-Number.MAX_VALUE, Number.MAX_VALUE]), [0, 0]);
  assert.equal(nextUp(0), Number.MIN_VALUE);
  assert.equal(nextDown(0), -Number.MIN_VALUE);
  assert.equal(nextDown(nextUp(1)), 1);
  for (const fn of [intervalAdd, intervalSub, intervalMul]) assert.throws(() => fn([NaN, 0], [0, 1]));
  assert.throws(() => intervalAdd([Number.MAX_VALUE, Number.MAX_VALUE], [Number.MAX_VALUE, Number.MAX_VALUE]));
  assert.throws(() => intervalMul([Number.MAX_VALUE, Number.MAX_VALUE], [2, 2]));
});

test('outward F32 endpoint bits cover ties, signs, exact values and subnormals', () => {
  assert.deepEqual(outwardF32([1, 1]).map(bits), [0x3f800000, 0x3f800000]);
  assert.deepEqual(outwardF32([1 + 2 ** -24, 1 + 2 ** -24]).map(bits), [0x3f800000, 0x3f800001]);
  assert.deepEqual(outwardF32([-1 - 2 ** -24, -1 - 2 ** -24]).map(bits), [0xbf800001, 0xbf800000]);
  assert.deepEqual(outwardF32([Number.MIN_VALUE, Number.MIN_VALUE]).map(bits), [0, 1]);
  assert.deepEqual(outwardF32([-Number.MIN_VALUE, -Number.MIN_VALUE]).map(bits), [0x80000001, 0x80000000]);
  assert.throws(() => outwardF32([Number.MAX_VALUE, Number.MAX_VALUE]));
  assert.throws(() => composeHeightInterval({ version: 1, parent: [-Number.MAX_VALUE, 0] }));
});
