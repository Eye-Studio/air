import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaticMeshQueryPacket, validateStaticMeshQueryPacket } from '../engine/render/static-mesh-query-packet.mjs';
import { createCharacterShadowBvh, MAX_CHARACTER_SHADOW_TRIS } from '../engine/character/shadow-bvh.mjs';

const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
function mesh(x = 0, materialIndex = 0, Index = Uint16Array) {
  return {
    positions: new Float32Array([x, 0, 0, x + 1, 0, 0, x, 1, 0]),
    normals: new Float32Array([3, 4, 0, 0, 0, -2, 1, 2, 2]),
    uvs: new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]),
    indices: new Index([2, 0, 1]), materialIndex,
  };
}
function fixture() {
  return createStaticMeshQueryPacket([mesh(10, 0), mesh(-10, 65535, Uint32Array), mesh(4, 17), mesh(-4, 18)]);
}
function clone(packet) {
  return { ...packet, data: packet.data.slice(), normals: packet.normals.slice(),
    bounds: { min: [...packet.bounds.min], max: [...packet.bounds.max] } };
}

test('two meshes preserve original vertex, UV, material and normalized-normal mapping', () => {
  const meshes = [mesh(10, 0), mesh(-10, 65535, Uint32Array)];
  const p = createStaticMeshQueryPacket(meshes);
  assert.equal(validateStaticMeshQueryPacket(p), p);
  assert.equal(p.nodeCount, 3);
  assert.equal(p.triangleOffset, 24);
  assert.equal(p.data.byteLength, 3 * 32 + 2 * 64);
  assert.equal(p.normals.length, 24);
  for (let t = 0; t < meshes.length; t++) {
    const m = meshes[t];
    const base = p.triangleOffset + t * 16;
    for (let v = 0; v < 3; v++) {
      const index = m.indices[v];
      assert.deepEqual(p.data.slice(base + v * 3, base + v * 3 + 3), m.positions.slice(index * 3, index * 3 + 3));
      assert.deepEqual(p.data.slice(base + 9 + v * 2, base + 11 + v * 2), m.uvs.slice(index * 2, index * 2 + 2));
      const n = m.normals.slice(index * 3, index * 3 + 3);
      const length = Math.hypot(...n);
      assert.deepEqual(p.normals.slice(t * 12 + v * 3, t * 12 + v * 3 + 3), Float32Array.from(n, x => x / length));
    }
    assert.equal(p.data[base + 15], m.materialIndex);
    assert.deepEqual([...p.normals.slice(t * 12 + 9, t * 12 + 12)], [0, 0, 0]);
  }
  assert.deepEqual(Object.keys(p).sort(), ['bounds', 'data', 'nodeCount', 'normals', 'triCount', 'triangleOffset']);
});

test('real builder topology and stackless escapes visit only intersecting leaves', () => {
  const p = fixture();
  validateStaticMeshQueryPacket(p);
  const positions = new Float32Array([10, 0, 0, 11, 0, 0, 10, 1, 0, -10, 0, 0, -9, 0, 0, -10, 1, 0,
    4, 0, 0, 5, 0, 0, 4, 1, 0, -4, 0, 0, -3, 0, 0, -4, 1, 0]);
  const reference = createCharacterShadowBvh(positions, new Uint32Array([2, 0, 1, 5, 3, 4, 8, 6, 7, 11, 9, 10]));
  reference.refit(positions, new Float32Array(24), identity);
  assert.deepEqual(p.data.slice(0, p.triangleOffset), reference.data.slice(0, reference.triangleOffset));
  for (const [x, expected] of [[10.25, [0]], [-9.75, [1]], [4.25, [2]], [-3.75, [3]], [100, []]]) {
    const hits = [];
    let steps = 0;
    let skipped = false;
    for (let i = 0; i < p.nodeCount;) {
      assert.ok(++steps <= p.nodeCount);
      const b = i * 8;
      // A +Z ray at (x, .25, -1) crosses these coplanar triangle bounds.
      if (x < p.data[b] || x > p.data[b + 4] || 0.25 < p.data[b + 1] || 0.25 > p.data[b + 5]) {
        skipped ||= p.data[b + 3] > i + 1;
        i = p.data[b + 3];
      } else {
        if (p.data[b + 7] >= 0) hits.push(p.data[b + 7]);
        i++;
      }
    }
    assert.deepEqual(hits, expected);
    assert.ok(skipped);
  }
});

test('packets own snapshots and do not expose refit or topology', () => {
  const m = mesh();
  const p = createStaticMeshQueryPacket([m]);
  const before = clone(p);
  m.positions.fill(100); m.normals.fill(0); m.uvs.fill(99); m.indices.fill(0); m.materialIndex = 44;
  assert.deepEqual(p, before);
  const another = createStaticMeshQueryPacket([mesh()]);
  p.data.fill(0); p.normals.fill(0); p.bounds.min.fill(100);
  assert.deepEqual(another, before);
  assert.equal(p.refit, undefined);
});

test('normalization uses f64 for huge and subnormal f32 normals', () => {
  const m = mesh();
  m.normals.set([3e38, 3e38, 0, 1e-45, 0, 0, 0, 0, -1e-45]);
  const p = createStaticMeshQueryPacket([m]);
  validateStaticMeshQueryPacket(p);
  assert.deepEqual([...p.normals.slice(0, 3)], [0, 0, -1]);
  assert.ok(Math.abs(p.normals[3] - Math.SQRT1_2) < 1e-7);
});

test('mesh and combined triangle budget boundaries', () => {
  validateStaticMeshQueryPacket(createStaticMeshQueryPacket(Array.from({ length: 64 }, () => mesh())));
  assert.throws(() => createStaticMeshQueryPacket([]), RangeError);
  assert.throws(() => createStaticMeshQueryPacket(Array.from({ length: 65 }, () => mesh())), RangeError);
  const m = mesh();
  m.indices = new Uint32Array(MAX_CHARACTER_SHADOW_TRIS * 3);
  const p = createStaticMeshQueryPacket([m]);
  assert.equal(p.triCount, MAX_CHARACTER_SHADOW_TRIS);
  validateStaticMeshQueryPacket(p);
  assert.throws(() => createStaticMeshQueryPacket([m, mesh()]), /budget/);
});

test('reject malformed arrays, indices, normals, UVs and materials', () => {
  assert.throws(() => createStaticMeshQueryPacket(null), TypeError);
  assert.throws(() => createStaticMeshQueryPacket([null]), TypeError);
  const invalid = [
    m => { m.positions = []; }, m => { m.normals = new Float64Array(9); },
    m => { m.uvs = new Float64Array(6); }, m => { m.indices = [0, 1, 2]; },
    m => { m.indices = new Int32Array([0, 1, 2]); },
    m => { m.positions = new Float32Array(); }, m => { m.positions = new Float32Array(8); },
    m => { m.normals = new Float32Array(6); }, m => { m.uvs = new Float32Array(5); },
    m => { m.indices = new Uint16Array(); }, m => { m.indices = new Uint32Array([0, 1]); },
    m => { m.indices[0] = 3; }, m => { m.normals.fill(0, 0, 3); },
  ];
  for (const field of ['positions', 'normals', 'uvs']) {
    for (const value of [NaN, Infinity, -Infinity]) invalid.push(m => { m[field][0] = value; });
  }
  for (const value of [-1, 65536, 0.5, NaN, Infinity, '1', undefined]) {
    invalid.push(m => { m.materialIndex = value; });
  }
  for (const mutate of invalid) {
    const m = mesh(); mutate(m);
    assert.throws(() => createStaticMeshQueryPacket([m]));
  }
});

test('validator rejects tampered counts, arrays, topology, containment, materials and normals', () => {
  const source = fixture();
  const leaf = Array.from({ length: source.nodeCount }, (_, i) => i).filter(i => source.data[i * 8 + 7] >= 0);
  const mutations = [
    p => { p.triCount = 0; }, p => { p.triCount = MAX_CHARACTER_SHADOW_TRIS + 1; },
    p => { p.nodeCount++; }, p => { p.triangleOffset++; },
    p => { p.data = p.data.slice(1); }, p => { p.normals = p.normals.slice(1); },
    p => { p.data = [...p.data]; }, p => { p.normals = [...p.normals]; },
    p => { p.data[0] = NaN; }, p => { p.normals[0] = Infinity; },
    p => { p.bounds.min[0]++; }, p => { delete p.bounds; },
    p => { p.data[3]--; }, p => { p.data[11] = 1; },
    p => { p.data[11] = 3.5; }, p => { p.data[7] = -2; },
    p => { p.data[leaf[0] * 8 + 7] = p.data[leaf[1] * 8 + 7]; },
    p => { p.data[leaf[0] * 8 + 7] = 4; },
    p => { p.data[leaf[0] * 8 + 7] = 0.5; },
    p => { p.data[leaf[0] * 8 + 3]++; },
    p => { p.data[4] = 0; p.bounds.max[0] = 0; },
    p => { p.data[leaf[0] * 8] = p.data[leaf[0] * 8 + 4]; },
    p => { p.data[p.triangleOffset] = 999; },
    p => { p.data[p.triangleOffset + 15] = -1; },
    p => { p.data[p.triangleOffset + 15] = 65536; },
    p => { p.data[p.triangleOffset + 15] = 0.5; },
    p => { p.normals.fill(0, 0, 3); }, p => { p.normals[0] = 2; },
    p => { p.normals[9] = 1; },
  ];
  for (const [i, mutate] of mutations.entries()) {
    const p = clone(source); mutate(p);
    assert.throws(() => validateStaticMeshQueryPacket(p), undefined, `mutation ${i}`);
  }
  assert.throws(() => validateStaticMeshQueryPacket(null), TypeError);
  validateStaticMeshQueryPacket(source);
});
