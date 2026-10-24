import test from 'node:test';
import assert from 'node:assert/strict';
import {createWaterTriangleVisibilityPlan as createPlan,
  refitWaterTriangleVisibility as refit} from '../engine/water/triangle-visibility-plan.mjs';
import {WATER_TRIANGLE_CLUSTER_SIZE as CLUSTER} from '../engine/water/triangle-visibility-contract.mjs';

const EMPTY = 0x40000000;
const INTERNAL = 0x80000000;
const f = Math.fround;

function mesh(count) {
  const vertices = new Float32Array([
    2, 3, 4, 1, 0, 1, 0, 1,
    2, 5, 6, 1, 0, 1, 0, 1,
    7, 4, 4, 1, 0, 1, 0, 1,
  ]);
  const indices = new Uint32Array(count * 3);
  for (let i = 0; i < count; i++) indices.set([0, 1, 2], i * 3);
  return {vertices, indices};
}

function node(buffer, index) {
  const floats = new Float32Array(buffer, index * 32, 8);
  const words = new Uint32Array(buffer, index * 32, 8);
  return {lo: [...floats.slice(0, 3)], kind: words[3],
    hi: [...floats.slice(4, 7)], first: words[7]};
}

function assertZero(buffer, index, kind = 0) {
  assert.deepEqual([...new Uint32Array(buffer, index * 32, 8)], [0, 0, 0, kind, 0, 0, 0, 0]);
}

test('canonical topology, contiguous ranges and four children per parent', () => {
  for (const count of [1, 31, 32, 33, 128, 129, 512, 513, 2049, 289024, 1048576]) {
    const plan = createPlan(count);
    assert.equal(plan.triangleCount, count);
    assert.equal(plan.clusterCount, Math.ceil(count / CLUSTER));
    assert.ok(plan.leafCapacity >= plan.clusterCount);
    assert.ok(plan.leafCapacity === 1 || plan.leafCapacity / 4 < plan.clusterCount);
    let end = 0;
    for (const [i, level] of plan.levels.entries()) {
      assert.deepEqual(level, {offset: end, count: plan.leafCapacity / 4 ** i,
        childOffset: i === 0 ? 0 : plan.levels[i - 1].offset});
      if (i > 0) {
        assert.equal(level.count * 4, plan.levels[i - 1].count);
        assert.equal(level.childOffset + level.count * 4, level.offset);
      }
      end += level.count;
    }
    assert.equal(end, plan.nodeCount);
    assert.equal(plan.root, end - 1);
    assert.equal(plan.levels.at(-1).count, 1);
    assert.equal(plan.nodeBytes, end * 32);
    assert.ok(plan.nodeBytes < 2 ** 32);
  }
  const actual = createPlan(289024);
  assert.deepEqual([actual.clusterCount, actual.leafCapacity, actual.nodeCount, actual.nodeBytes],
    [9032, 16384, 21845, 699040]);
  assert.equal(CLUSTER,32);
});

test('small metadata is deeply frozen and has no mesh-sized allocations', () => {
  const plan = createPlan(1048576);
  assert.deepEqual(Object.keys(plan).sort(), ['triangleCount', 'clusterCount', 'leafCapacity',
    'nodeCount', 'nodeBytes', 'root', 'levels'].sort());
  assert.equal(Object.getPrototypeOf(plan), Object.prototype);
  assert.ok(Object.isFrozen(plan));
  assert.ok(Object.isFrozen(plan.levels));
  assert.ok(plan.levels.length <= 9);
  for (const level of plan.levels) {
    assert.ok(Object.isFrozen(level));
    assert.deepEqual(Object.keys(level).sort(), ['offset', 'count', 'childOffset'].sort());
    assert.throws(() => { level.offset = 7; }, TypeError);
  }
  assert.throws(() => { plan.root = 0; }, TypeError);
  assert.throws(() => plan.levels.push({}), TypeError);
});

test('counts reject malformed values without coercion', () => {
  for (const count of [undefined, null, true, false, '32', 32n, Symbol(), {}, [], NaN,
    Infinity, -Infinity, -1, 0, 1.5, 1048577, 2 ** 32 + 1]) {
    assert.throws(() => createPlan(count), RangeError);
  }
});

test('refit rejects malformed input shapes and noncanonical plans', () => {
  const plan = createPlan(1);
  const input = mesh(1);
  for (const vertices of [[], new Float64Array(24), new Float32Array(0), new Float32Array(23)]) {
    assert.throws(() => refit(plan, {...input, vertices}), TypeError);
  }
  for (const indices of [[], new Int32Array(3), new Uint32Array(2), new Uint32Array(6)]) {
    assert.throws(() => refit(plan, {...input, indices}), TypeError);
  }
  assert.throws(() => refit(plan), TypeError);
  assert.throws(() => refit(null, input), TypeError);
  for (const key of ['clusterCount', 'leafCapacity', 'nodeCount', 'nodeBytes', 'root']) {
    assert.throws(() => refit({...plan, [key]: plan[key] + 1}, input), TypeError);
  }
  assert.throws(() => refit({...plan, levels: []}, input), TypeError);
  assert.throws(() => refit({...plan, levels: [{...plan.levels[0], childOffset: 1}]}, input), TypeError);
  assert.deepEqual(refit(structuredClone(plan), input), refit(plan, input));
});

test('small meshes encode exact leaf ranges, padding-only empties and packed words', () => {
  for (const count of [1, 15, 16, 17, 32, 33, 129, 513]) {
    const plan = createPlan(count);
    const buffer = refit(plan, mesh(count));
    assert.ok(buffer instanceof ArrayBuffer);
    assert.equal(buffer.byteLength, plan.nodeBytes);
    for (let leaf = 0; leaf < plan.leafCapacity; leaf++) {
      if (leaf >= plan.clusterCount) {
        assertZero(buffer, leaf, EMPTY);
      } else {
        const value = node(buffer, leaf);
        assert.equal(value.kind, Math.min(CLUSTER, count - leaf * CLUSTER));
        assert.equal(value.first, leaf * CLUSTER);
        assert.deepEqual(value.lo, [2, 3, 4].map(x => f(x - f(1e-5))));
        assert.deepEqual(value.hi, [7, 5, 6].map(x => f(x + f(1e-5))));
      }
    }
    for (const level of plan.levels.slice(1)) {
      for (let i = 0; i < level.count; i++) {
        const first = level.childOffset + i * 4;
        const children = Array.from({length: 4}, (_, j) => node(buffer, first + j));
        if (children.every(child => child.kind === EMPTY)) {
          assertZero(buffer, level.offset + i, EMPTY);
        } else {
          const parent = node(buffer, level.offset + i);
          assert.equal(parent.kind, INTERNAL);
          assert.equal(parent.first, first);
          assert.deepEqual(parent.lo, node(buffer, 0).lo);
          assert.deepEqual(parent.hi, node(buffer, 0).hi);
        }
      }
    }
  }
});

test('f32 relative padding applies once to leaves, with parent unions excluding padding', () => {
  const input = mesh(CLUSTER+1);
  for (let i = 0; i < input.vertices.length; i += 8) input.vertices[i] += 1000;
  const plan = createPlan(CLUSTER+1);
  const buffer = refit(plan, input);
  const pad = f(1007 * f(8 * 2 ** -23));
  assert.equal(node(buffer, 0).lo[0], f(1002 - pad));
  assert.equal(node(buffer, 0).hi[0], f(1007 + pad));
  assert.deepEqual(node(buffer, plan.root).lo, node(buffer, 0).lo);
  assert.deepEqual(node(buffer, plan.root).hi, node(buffer, 0).hi);
});

test('parents union distinct occupied children without pulling in zero padding boxes', () => {
  const input = mesh(CLUSTER+1);
  const vertices = new Float32Array(48);
  vertices.set(input.vertices);
  vertices.set(input.vertices, 24);
  for (let i = 24; i < 48; i += 8) {
    vertices[i] += 100;
    vertices[i + 1] += 200;
    vertices[i + 2] += 300;
  }
  input.indices.set([3, 4, 5], CLUSTER * 3);
  const plan = createPlan(CLUSTER+1);
  const buffer = refit(plan, {...input, vertices});
  const a = node(buffer, 0);
  const b = node(buffer, 1);
  const root = node(buffer, plan.root);
  assert.deepEqual(root.lo, a.lo.map((x, axis) => Math.min(x, b.lo[axis])));
  assert.deepEqual(root.hi, a.hi.map((x, axis) => Math.max(x, b.hi[axis])));
  assert.ok(root.lo.every(x => x > 0));
});

test('invalid vertex data, indices and folded/degenerate triangles poison leaves and ancestors', () => {
  const mutations = [
    input => { input.indices[CLUSTER * 3] = 3; },
    input => { input.indices[CLUSTER * 3] = 0xffffffff; },
    input => { input.indices.set([0, 2, 1], CLUSTER * 3); },
    input => { input.indices.set([0, 0, 0], CLUSTER * 3); },
    ...Array.from({length: 8}, (_, component) => input => { input.vertices[component] = NaN; }),
    input => { input.vertices[0] = Infinity; },
    input => { input.vertices[3] = f(0.999); },
    input => { input.vertices[3] = 2; },
    input => { input.vertices[0] = -3e38; input.vertices[16] = 3e38; },
    // f64 area is positive, but the required f32 projected area underflows to zero.
    input => { input.vertices[10] = f(1e-30); input.vertices[18] = 0;
      input.vertices[2] = 0; input.vertices[16] = f(1e-30); input.vertices[0] = 0; input.vertices[8] = 0; },
  ];
  const plan = createPlan(513);
  for (const mutate of mutations) {
    const input = mesh(513);
    mutate(input);
    const buffer = refit(plan, input);
    assertZero(buffer, 1);
    let index = 1;
    for (const level of plan.levels.slice(1)) {
      index = level.offset + Math.floor((index - level.childOffset) / 4);
      assertZero(buffer, index);
    }
    assertZero(buffer, plan.leafCapacity - 1, EMPTY);
  }
});

test('refits are deterministic, fully initialized, fresh and do not alias inputs', () => {
  const plan = createPlan(129);
  const input = mesh(129);
  const verticesBefore = input.vertices.slice();
  const indicesBefore = input.indices.slice();
  const first = refit(plan, input);
  const second = refit(plan, input);
  assert.notEqual(first, second);
  assert.deepEqual(first, second);
  assert.deepEqual(input.vertices, verticesBefore);
  assert.deepEqual(input.indices, indicesBefore);
  input.vertices.fill(NaN);
  input.indices.fill(0xffffffff);
  assert.deepEqual(first, second);
  const invalid = refit(plan, input);
  assertZero(invalid, plan.root);
  new Uint32Array(first).fill(0xffffffff);
  assert.notDeepEqual(first, second);
  assert.deepEqual(second, refit(plan, {vertices: verticesBefore, indices: indicesBefore}));
});

test('actual and maximum triangle counts refit within exact bounded node memory (CPU only)', () => {
  for (const [count, capacity, nodes, bytes] of [[289024, 16384, 21845, 699040],
    [1048576, 65536, 87381, 2796192]]) {
    const plan = createPlan(count);
    assert.deepEqual([plan.leafCapacity, plan.nodeCount, plan.nodeBytes], [capacity, nodes, bytes]);
    const buffer = refit(plan, mesh(count));
    assert.equal(buffer.byteLength, bytes);
    assert.equal(node(buffer, plan.root).kind, INTERNAL);
    assert.equal(node(buffer, plan.clusterCount - 1).kind, Math.min(CLUSTER,count-(plan.clusterCount-1)*CLUSTER));
    if(plan.clusterCount<capacity)assertZero(buffer, capacity - 1, EMPTY);
    else assert.equal(node(buffer,capacity-1).kind,CLUSTER);
  }
});
