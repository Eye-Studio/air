import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createTerrainTriangleBvh } from '../engine/terrain/triangle-bvh.mjs';

function grid(cells) {
  const positions = new Float32Array((cells + 1) ** 2 * 3), indices = new Uint32Array(cells ** 2 * 6);
  for (let z = 0; z <= cells; z++) for (let x = 0; x <= cells; x++) {
    const at = (z * (cells + 1) + x) * 3;
    positions.set([x - cells / 2, x * 0.25 - z * 0.125 + Math.sin(x * 0.1), z - cells / 2], at);
  }
  let at = 0;
  for (let z = 0; z < cells; z++) for (let x = 0; x < cells; x++) {
    const a = z * (cells + 1) + x, b = a + 1, c = a + cells + 1;
    indices.set([a, c, b, b, c, c + 1], at); at += 6;
  }
  return { positions, indices };
}
function inspect(packet) {
  const { data, nodeCount, triangleCount, triangleOffset } = packet;
  assert.ok(Object.isFrozen(packet));
  assert.equal(nodeCount, 2 * triangleCount - 1);
  assert.equal(triangleOffset, nodeCount * 8);
  assert.equal(data.length, triangleOffset + triangleCount * 16);
  assert.equal(packet.bytes, data.byteLength);
  assert.ok(data.every(Number.isFinite));
  const seen = new Set();
  function visit(node) {
    const at = node * 8, escape = data[at + 3], tri = data[at + 7];
    assert.ok(Number.isInteger(escape) && escape > node && escape <= nodeCount);
    for (let k = 0; k < 3; k++) assert.ok(data[at + k] <= data[at + 4 + k]);
    if (tri >= 0) {
      assert.ok(Number.isInteger(tri) && tri < triangleCount && !seen.has(tri));
      seen.add(tri); assert.equal(escape, node + 1);
    } else {
      assert.equal(tri, -1);
      const right = visit(node + 1);
      assert.equal(visit(right), escape);
      for (const child of [node + 1, right]) for (let k = 0; k < 3; k++) {
        assert.ok(data[at + k] <= data[child * 8 + k]);
        assert.ok(data[at + 4 + k] >= data[child * 8 + 4 + k]);
      }
    }
    return escape;
  }
  assert.equal(visit(0), nodeCount);
  assert.equal(seen.size, triangleCount);
}

test('owned packet topology, original IDs, padding, typed subviews and mutation isolation', () => {
  const g = grid(7), p = new Float32Array(g.positions.length + 6), ids = new Uint32Array(g.indices.length + 4);
  p.set(g.positions, 3); ids.set(g.indices, 2);
  const packet = createTerrainTriangleBvh(p.subarray(3, -3), ids.subarray(2, -2));
  inspect(packet);
  for (let tri = 0; tri < packet.triangleCount; tri++) {
    const base = packet.triangleOffset + tri * 16;
    for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) {
      assert.equal(packet.data[base + v * 3 + k], g.positions[g.indices[tri * 3 + v] * 3 + k]);
    }
    assert.ok(packet.data.subarray(base + 9, base + 16).every(x => x === 0));
  }
  const saved = packet.data.slice();
  p.fill(999); ids.fill(0);
  assert.deepEqual(packet.data, saved);
  assert.deepEqual(createTerrainTriangleBvh(g.positions, new Uint16Array(g.indices)).data, saved);
});

test('bounds enclose all tolerance polygon vertices and shared-edge/grazing geometric witnesses', () => {
  const g = grid(17), packet = createTerrainTriangleBvh(g.positions, g.indices);
  inspect(packet);
  for (let node = 0; node < packet.nodeCount; node++) {
    const at = node * 8, tri = packet.data[at + 7]; if (tri < 0) continue;
    const vertices = [0, 1, 2].map(v => Array.from(g.positions.subarray(g.indices[tri * 3 + v] * 3, g.indices[tri * 3 + v] * 3 + 3)));
    const [a, b, c] = vertices, e1 = b.map((x, k) => x - a[k]), e2 = c.map((x, k) => x - a[k]);
    const scale = Math.max(1, ...vertices.flat().map(Math.abs));
    const guard = 4 * 1.1920929e-7 * scale / Math.max(1e-12, Math.min(Math.hypot(...e1), Math.hypot(...e2)));
    for (const [u, v] of [[-guard, -guard], [1 + guard, -guard], [1 + guard, 0], [-guard, 1 + 2 * guard], [0.5, 0.5], [0, 0], [0, 1], [1, 0]]) {
      const point = a.map((x, k) => x + u * e1[k] + v * e2[k]);
      for (let k = 0; k < 3; k++) {
        assert.ok(point[k] >= packet.data[at + k] && point[k] <= packet.data[at + 4 + k]);
      }
      // Independent double slab intersection of shallow and parallel-axis rays.
      for (const direction of [[1, 1e-8, 0], [-2, -1e-7, 0.5], [0, 1, 0]]) {
        const origin = point.map((x, k) => x - direction[k] * 20);
        let near = 0, far = 40;
        for (let k = 0; k < 3; k++) {
          const lo = packet.data[at + k], hi = packet.data[at + 4 + k];
          if (direction[k] === 0) assert.ok(origin[k] >= lo && origin[k] <= hi);
          else {
            const t0 = (lo - origin[k]) / direction[k], t1 = (hi - origin[k]) / direction[k];
            near = Math.max(near, Math.min(t0, t1)); far = Math.min(far, Math.max(t0, t1));
          }
        }
        assert.ok(near <= far && near <= 20 && far >= 20);
      }
    }
  }
});

test('translated, tiny-edge and signed-zero triangles retain finite outward envelopes', () => {
  for (const positions of [
    new Float32Array([-0, 0, -0, 1e-10, 0, 0, 0, 0, 2e-10]),
    new Float32Array([1e6, 1e6, 1e6, 1e6 + 0.25, 1e6, 1e6, 1e6, 1e6, 1e6 + 0.5]),
  ]) {
    const packet = createTerrainTriangleBvh(positions, new Uint16Array([0, 1, 2]));
    inspect(packet);
    assert.deepEqual(packet.data.slice(packet.triangleOffset, packet.triangleOffset + 9), positions);
    for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) {
      assert.ok(positions[v * 3 + k] >= packet.data[k] && positions[v * 3 + k] <= packet.data[4 + k]);
    }
  }
});

test('poison, index/dimension/budget errors, zero area and impossible outward ranges reject', () => {
  const p = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), i = new Uint32Array([0, 1, 2]);
  for (const bad of [null, [], new Float64Array(p), new Float32Array(0), new Float32Array(4)]) {
    assert.throws(() => createTerrainTriangleBvh(bad, i));
  }
  for (const bad of [null, [0, 1, 2], new Int32Array(i), new Uint32Array(0), new Uint32Array([0, 1]), new Uint32Array([0, 1, 3]), new Uint32Array(524289 * 3)]) {
    assert.throws(() => createTerrainTriangleBvh(p, bad));
  }
  for (const value of [NaN, Infinity, -Infinity]) {
    const bad = p.slice(); bad[0] = value;
    assert.throws(() => createTerrainTriangleBvh(bad, i), /finite/);
  }
  assert.throws(() => createTerrainTriangleBvh(p, new Uint16Array([0, 0, 0])), /zero-area/);
  const overflow = p.slice(); overflow[0] = Math.fround(3.4028234663852886e38);
  assert.throws(() => createTerrainTriangleBvh(overflow, i), /overflow|range/);
});

test('128x128 cell grid build size/time diagnostic (not traversal or GPU performance)', t => {
  const g = grid(128), start = performance.now();
  const packet = createTerrainTriangleBvh(g.positions, g.indices);
  const ms = performance.now() - start;
  inspect(packet);
  assert.equal(packet.triangleCount, 32768);
  assert.equal(packet.bytes, 4194272);
  t.diagnostic(`128x128 cells: triangles=${packet.triangleCount}, bytes=${packet.bytes}, CPU build=${ms.toFixed(2)}ms`);
});

test('maximum 524288 triangles retains exact f32 IDs/escapes and bounded packet allocation', () => {
  const p = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const indices = new Uint32Array(524288 * 3);
  for (let j = 0; j < indices.length; j++) indices[j] = j % 3;
  const packet = createTerrainTriangleBvh(p, indices);
  assert.equal(packet.triangleCount, 524288);
  assert.equal(packet.nodeCount, 1048575);
  assert.equal(packet.bytes, 67108832);
  assert.equal(packet.data[3], packet.nodeCount);
  assert.ok(packet.triangleOffset < 2 ** 24);
});
