import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  createCharacterShadowGeometryBvh,
  getCharacterShadowTopologySnapshot,
} from '../engine/character/shadow-geometry.generated.mjs';
import {
  createCharacterShadowBvh as frozenBvh,
  getCharacterShadowTopologySnapshot as frozenSnapshot,
} from '../tools/fixtures/character-shadow-bvh-eade65b7.mjs';

const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const words = data => new Uint32Array(data.buffer, data.byteOffset, data.length);

function mesh(count) {
  const positions = Float32Array.from({ length: (count + 2) * 3 }, (_, i) => Math.sin(i * 0.37) * 3);
  positions.set([0, -0, 0, -0, 0, -0]);
  return {
    positions,
    indices: Uint32Array.from({ length: count * 3 }, (_, i) => Math.floor(i / 3) + i % 3),
    uvs: Float32Array.from({ length: (count + 2) * 2 }, (_, i) => i * -0.125),
  };
}

function sameGeometry(actual, expected) {
  for (const key of ['nodeCount', 'triangleOffset', 'triCount']) {
    assert.equal(actual[key], expected[key], key);
  }
  assert.equal(actual.triangleOffset, actual.nodeCount * 8);
  assert.equal(actual.data.length, actual.triangleOffset + actual.triCount * 16);
  assert.equal(actual.data.length, expected.data.length);
  const a = words(actual.data), b = words(expected.data);
  assert.deepEqual(a.subarray(0, actual.triangleOffset), b.subarray(0, expected.triangleOffset));
  for (let t = 0; t < actual.triCount; t++) {
    const offset = actual.triangleOffset + t * 16;
    assert.deepEqual(a.subarray(offset, offset + 9), b.subarray(offset, offset + 9));
  }
}

test('static geometry API oracle is pinned to normalized-LF pre-change canonical source', () => {
  const source = readFileSync(new URL('../tools/fixtures/character-shadow-bvh-eade65b7.mjs', import.meta.url), 'utf8')
    .replace(/\r\n/g, '\n');
  assert.equal(createHash('sha256').update(source).digest('hex'),
    '8e2750ddba4fb9c9f2df5fcb79fbc7c154e5556bec4fd054cff0723a20cb561c');
});

for (const count of [1, 2, 3, 17, 257, 4097]) {
  test(`static geometry API preserves every node/position word across repeated poses: ${count} triangles`, () => {
    const { positions, indices, uvs } = mesh(count);
    const initial = positions.slice();
    const actual = createCharacterShadowGeometryBvh(positions, indices);
    const expected = frozenBvh(positions, indices);
    const published = actual.data;
    sameGeometry(actual, expected);
    for (let frame = 0; frame < 10; frame++) {
      positions.set(initial);
      const model = identity();
      if (frame === 1 || frame === 7) {
        model[0] = 0.8; model[2] = 0.6; model[8] = -0.6; model[10] = 0.8;
        model[12] = 512.25; model[13] = -31.5; model[14] = 1e6;
      }
      if (frame === 2) { model[0] = -1.25; model[5] = 0.5; model[9] = 0.125; }
      if (frame === 3) { model[0] = 0; model[5] = 0; model[10] = 0; }
      if (frame === 4) {
        positions.fill(-0);
        model[12] = -0; model[13] = -0; model[14] = -0;
      }
      if (frame === 5 || frame === 6) positions[positions.length - 2] += 0.03125;
      if (frame >= 5) indices.fill(0);
      expected.refit(positions, uvs, model);
      assert.equal(actual.refitPositions(positions, frame === 8 ? Array.from(model) : model), actual);
      assert.equal(actual.data, published, 'published allocation stays stable');
      sameGeometry(actual, expected);
      if (frame === 4) {
        assert.equal(words(actual.data)[actual.triangleOffset], 0x80000000, 'exercise negative zero');
      }
    }
  });
}

test('geometry topology snapshot retains generic layout and owns independent index/node copies', () => {
  for (const IndexArray of [Uint16Array, Uint32Array]) {
    const { positions, indices: source, uvs } = mesh(17);
    const indices = new IndexArray(source);
    const actual = createCharacterShadowGeometryBvh(positions, indices);
    const expected = frozenBvh(positions, indices);
    const baseline = frozenSnapshot(expected);
    const snapshot = getCharacterShadowTopologySnapshot(actual);
    assert.deepEqual(Object.keys(snapshot).sort(), Object.keys(baseline).sort());
    assert.deepEqual(snapshot, baseline);
    assert.ok(snapshot.indices instanceof Uint32Array);
    assert.ok(snapshot.nodes instanceof Float32Array);
    assert.equal(snapshot.nodes.length, actual.nodeCount * 8);
    assert.equal(snapshot.vertexCount, positions.length / 3);
    indices.fill(0);
    snapshot.indices.fill(0xffffffff);
    snapshot.nodes.fill(123);
    actual.data.fill(-7.25);
    assert.deepEqual(getCharacterShadowTopologySnapshot(actual), baseline);
    for (const packet of [actual, expected]) packet.data.fill(0);
    actual.refitPositions(positions, identity());
    expected.refit(positions, uvs, identity());
    sameGeometry(actual, expected);
    assert.deepEqual(getCharacterShadowTopologySnapshot(actual), baseline);
  }
  assert.equal(getCharacterShadowTopologySnapshot({}), null);
});

test('geometry rejects bad positions/models before published writes and recovers after every failure', () => {
  const { positions, indices, uvs } = mesh(17);
  const actual = createCharacterShadowGeometryBvh(positions, indices);
  const expected = frozenBvh(positions, indices);
  actual.refitPositions(positions, identity());
  const nonfinitePosition = positions.slice(); nonfinitePosition[nonfinitePosition.length - 1] = NaN;
  const infinitePosition = positions.slice(); infinitePosition[infinitePosition.length - 1] = Infinity;
  const hugePosition = positions.slice(); hugePosition[hugePosition.length - 1] = 1e30;
  const hugeModel = identity(); hugeModel[10] = 1e30;
  const nonfiniteModel = identity(); nonfiniteModel[15] = NaN;
  const infiniteModel = identity(); infiniteModel[12] = Infinity;
  const cases = [
    [Array.from(positions), identity(), TypeError],
    [new Float32Array(), identity(), RangeError],
    [positions.slice(0, -1), identity(), RangeError],
    [positions.slice(3), identity(), RangeError],
    [new Float32Array(positions.length + 3), identity(), RangeError],
    [nonfinitePosition, identity(), RangeError],
    [infinitePosition, identity(), RangeError],
    [hugePosition, hugeModel, RangeError],
    [positions, new Float32Array(15), RangeError],
    [positions, new Float32Array(17), RangeError],
    [positions, nonfiniteModel, RangeError],
    [positions, infiniteModel, RangeError],
  ];
  for (const [badPositions, badModel, ErrorType] of cases) {
    const before = words(actual.data).slice();
    assert.throws(() => actual.refitPositions(badPositions, badModel), ErrorType);
    assert.deepEqual(words(actual.data), before, 'rejection cannot publish partial geometry');
    positions[7] += 0.125;
    actual.refitPositions(positions, identity());
    expected.refit(positions, uvs, identity());
    sameGeometry(actual, expected);
  }
});

test('geometry legacy refit misuse rejects with actionable refitPositions guidance without writes', () => {
  const { positions, indices, uvs } = mesh(3);
  const packet = createCharacterShadowGeometryBvh(positions, indices);
  packet.refitPositions(positions, identity());
  const before = words(packet.data).slice();
  for (const args of [[positions, uvs, identity()], [positions, identity()], []]) {
    assert.throws(() => packet.refit(...args), error => {
      assert.ok(error instanceof TypeError);
      assert.match(error.message, /refitPositions\s*\(\s*positions\s*,\s*modelMatrix\s*\)/);
      return true;
    });
    assert.deepEqual(words(packet.data), before);
  }
  const expected = frozenBvh(positions, indices);
  expected.refit(positions, uvs, identity());
  assert.equal(packet.refitPositions(positions, identity()), packet);
  sameGeometry(packet, expected);
});


test('static geometry module is ordinary ESM without runtime source evaluation', () => {
  const source = readFileSync(new URL('../engine/character/shadow-geometry.generated.mjs', import.meta.url), 'utf8');
  assert.match(source, /export function createCharacterShadowGeometryBvh\s*\(/);
  assert.match(source, /export function getCharacterShadowTopologySnapshot\s*\(/);
  assert.doesNotMatch(source, /\beval\s*\(|\b(?:new\s+)?Function\s*\(/);
  assert.doesNotMatch(source, /\bimport\s*\(|data:text\/javascript|node:(?:fs|vm|module)/);
  assert.doesNotMatch(source, /\bgeometryOnly\b/);
});
