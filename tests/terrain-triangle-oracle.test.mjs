import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ORACLE_TRIANGLES, rayTriangleNearestSet } from '../tools/terrain-triangle-oracle.mjs';

const square = () => ({ positions: [0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1],
  indices: [0, 1, 2, 1, 3, 2] });
const shoot = (mesh = square(), origin = [0.5, 0.5, 0], direction = [0, 0, 1]) =>
  rayTriangleNearestSet(mesh, origin, direction);

test('exact diagonal returns both equal nearest hits in source order', () => {
  assert.deepEqual(shoot(), [
    { sourceIndex: 0, normal: [0, 0, 1], t: 1 },
    { sourceIndex: 1, normal: [0, 0, 1], t: 1 },
  ]);
});

test('no epsilon expansion even one subnormal away from a shared edge', () => {
  const mesh = { positions: [0, -1, 1, 0, 1, 1, -1, 0, 1, 1, 0, 1],
    indices: [0, 1, 2, 1, 0, 3] };
  assert.deepEqual(shoot(mesh, [0, 0, 0]).map(h => h.sourceIndex), [0, 1]);
  assert.deepEqual(shoot(mesh, [Number.MIN_VALUE, 0, 0]).map(h => h.sourceIndex), [1]);
  assert.deepEqual(shoot(mesh, [-Number.MIN_VALUE, 0, 0]).map(h => h.sourceIndex), [0]);
  assert.deepEqual(shoot(square(), [0.5, 0.5 + Number.EPSILON, 0]).map(h => h.sourceIndex), [1]);
});

test('nearer occluder wins over the entire farther nearest set', () => {
  const mesh = square();
  mesh.positions.push(0, 0, 0.5, 1, 0, 0.5, 0, 1, 0.5);
  mesh.indices.push(4, 5, 6);
  assert.deepEqual(shoot(mesh), [{ sourceIndex: 2, normal: [0, 0, 1], t: 0.5 }]);
});

test('half-open interval filters BEFORE nearest selection, revealing a farther visible layer', () => {
  const mesh = square();
  mesh.positions.push(0, 0, .5, 1, 0, .5, 0, 1, .5); mesh.indices.push(4, 5, 6);
  const query = interval => rayTriangleNearestSet(mesh, [.25, .25, 0], [0, 0, 1], interval);
  assert.deepEqual(query({ minT: .75 }).map(h => h.t), [1]);
  assert.deepEqual(query({ minT: .5, maxT: 1 }).map(h => h.t), [.5]);
  assert.deepEqual(query({ minT: 1 }).map(h => h.t), [1]);
  assert.deepEqual(query({ minT: .75, maxT: 1 }), []);
  for (const interval of [{ minT: -1 }, { minT: NaN }, { maxT: 0 }, { minT: 1, maxT: 1 }])
    assert.throws(() => query(interval));
});

test('ratio comparisons distinguish extremely close distances', () => {
  const mesh = { positions: [0, 0, 1 + Number.EPSILON, 1, 0, 1 + Number.EPSILON,
    0, 1, 1 + Number.EPSILON, 0, 0, 1, 1, 0, 1, 0, 1, 1], indices: [0, 1, 2, 3, 4, 5] };
  assert.deepEqual(shoot(mesh).map(h => h.sourceIndex), [1]);
});

test('equal rational distances with different determinants retain all hits', () => {
  const mesh = square();
  mesh.positions.push(-2, -2, 1, 4, -2, 1, -2, 4, 1);
  mesh.indices.push(4, 5, 6);
  assert.deepEqual(shoot(mesh).map(h => [h.sourceIndex, h.t]), [[0, 1], [1, 1], [2, 1]]);
});

test('translated origin and a non-axis normalized ray preserve exact distances', () => {
  const mesh = { positions: [1, 1, 7, 5, 1, 7, 1, 5, 7], indices: [0, 1, 2] };
  const [hit] = shoot(mesh, [2, 2, 3], [0, 0, 1]);
  assert.equal(hit.t, 4);
  const direction = [0.6, 0, 0.8];
  const hits = shoot(mesh, [0, 2, 3], direction);
  assert.equal(hits.length, 1);
  assert.ok(Math.abs(hits[0].t - 5) < 1e-14);
});

test('winding reversal flips normal but not membership or distance', () => {
  const mesh = square();
  mesh.indices = [2, 1, 0, 2, 3, 1];
  const hits = shoot(mesh);
  assert.deepEqual(hits.map(h => h.sourceIndex), [0, 1]);
  for (const hit of hits) { assert.equal(hit.t, 1); assert.equal(hit.normal[2], -1); }
});

test('degenerate, parallel and outside triangles do not hit', () => {
  assert.deepEqual(shoot({ positions: [0, 0, 1, 1, 0, 1, 2, 0, 1], indices: [0, 1, 2] }), []);
  assert.deepEqual(shoot(square(), [0.5, 0.5, 0], [1, 0, 0]), []);
  assert.deepEqual(shoot(square(), [2, 2, 0]), []);
  assert.deepEqual(shoot({ positions: [], indices: [] }), []);
});

test('negative and zero ray distances are excluded', () => {
  assert.deepEqual(shoot(square(), [0.5, 0.5, 2]), []);
  assert.deepEqual(shoot(square(), [0.5, 0.5, 1]), []);
});

test('finite extremes and subnormal distances avoid predicate underflow', () => {
  for (const z of [Number.MIN_VALUE, 1e300]) {
    const mesh = { positions: [0, 0, z, 1, 0, z, 0, 1, z], indices: [0, 1, 2] };
    const [hit] = shoot(mesh, [0.25, 0.25, 0]);
    assert.equal(hit.t, z);
    assert.deepEqual(hit.normal, [0, 0, 1]);
  }
});

test('typed arrays work and later mesh mutations are not cached', () => {
  const mesh = { positions: Float32Array.from(square().positions), indices: Uint32Array.from(square().indices) };
  assert.equal(shoot(mesh).length, 2);
  for (let i = 2; i < mesh.positions.length; i += 3) mesh.positions[i] = -1;
  assert.deepEqual(shoot(mesh), []);
});

test('malformed, nonfinite and over-budget inputs are rejected', () => {
  for (const bad of [NaN, Infinity, -Infinity, '1', 1n]) {
    const mesh = square(); mesh.positions[0] = bad;
    assert.throws(() => shoot(mesh));
    assert.throws(() => shoot(square(), [bad, 0, 0]));
    assert.throws(() => shoot(square(), [0, 0, 0], [0, 0, bad]));
  }
  for (const indices of [[0, 1], [0, 1, -1], [0, 1, 4], [0, 1, 0.5], [0, 1, NaN]]) {
    assert.throws(() => shoot({ ...square(), indices }));
  }
  for (const direction of [[0, 0, 0], [0, 0, 2], [0, 1], [1e308, 1e308, 1e308]]) {
    assert.throws(() => shoot(square(), [0, 0, 0], direction));
  }
  assert.throws(() => shoot({ ...square(), positions: [0, 0] }));
  assert.throws(() => shoot(undefined, [0, 0]));
  assert.throws(() => shoot({ ...square(), indices: Array((MAX_ORACLE_TRIANGLES + 1) * 3).fill(0) }));
  assert.throws(() => shoot({ ...square(), positions: new DataView(new ArrayBuffer(8)) }));
});
