import test from 'node:test';
import assert from 'node:assert/strict';
import { createBoundaryLockedGridLods } from '../engine/terrain/boundary-locked-lod.mjs';
import { createGeometryLodPolicy } from '../engine/render/geometry-lod.mjs';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

function topology(mesh, cells, spacing) {
  const edges = new Map(); let area = 0;
  const p = id => Array.from(mesh.positions.subarray(id * 3, id * 3 + 3));
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const ids = Array.from(mesh.indices.subarray(i, i + 3)), [a, b, c] = ids.map(p);
    assert.equal(new Set(ids).size, 3);
    const doubleArea = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    assert.ok(doubleArea > 0); area += doubleArea / 2;
    for (let j = 0; j < 3; j++) {
      const from = ids[j], to = ids[(j + 1) % 3], key = [from, to].sort((a, b) => a - b).join(':');
      const list = edges.get(key) ?? []; list.push([from, to]); edges.set(key, list);
    }
  }
  assert.equal(area, (cells * spacing) ** 2);
  let boundaryEdges = 0;
  for (const occurrences of edges.values()) {
    if (occurrences.length === 1) {
      boundaryEdges++;
      const [a, b] = occurrences[0].map(p), half = cells * spacing / 2;
      assert.ok(a[0] === b[0] && Math.abs(a[0]) === half || a[2] === b[2] && Math.abs(a[2]) === half);
      assert.equal(Math.hypot(a[0] - b[0], a[2] - b[2]), spacing);
    } else {
      assert.equal(occurrences.length, 2);
      assert.deepEqual(occurrences[0], [...occurrences[1]].reverse());
    }
  }
  assert.equal(boundaryEdges, cells * 4);
}

function sampleMesh(mesh, x, z) {
  const p = mesh.positions;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i] * 3, b = mesh.indices[i + 1] * 3, c = mesh.indices[i + 2] * 3;
    const det = (p[b + 2] - p[c + 2]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 2] - p[c + 2]);
    const u = ((p[b + 2] - p[c + 2]) * (x - p[c]) + (p[c] - p[b]) * (z - p[c + 2])) / det;
    const v = ((p[c + 2] - p[a + 2]) * (x - p[c]) + (p[a] - p[c]) * (z - p[c + 2])) / det;
    if (u >= -1e-12 && v >= -1e-12 && u + v <= 1 + 1e-12)
      return u * p[a + 1] + v * p[b + 1] + (1 - u - v) * p[c + 1];
  }
  throw Error('Mesh has a hole');
}

test('every LOD is a complete oriented disk with original finest outer edges', () => {
  for (const cells of [1, 2, 4, 8, 16]) {
    const lod = createBoundaryLockedGridLods({ cells, spacing: 2,
      heights: Float32Array.from({ length: (cells + 1) ** 2 }, (_, i) => Math.sin(i) * 3) });
    for (const level of lod.levels) {
      const mesh = lod.copyMesh(level.id);
      topology(mesh, cells, 2);
      assert.equal(mesh.indices.length, level.triangleCount * 3);
      assert.ok(mesh.vertexCount <= (cells + 1) ** 2);
      assert.equal(new Set(mesh.sourceVertexIds).size, mesh.vertexCount);
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const c = lod.bounds.center;
        assert.ok(Math.hypot(mesh.positions[i] - c.x, mesh.positions[i + 1] - c.y,
          mesh.positions[i + 2] - c.z) <= lod.bounds.radius);
      }
    }
  }
});

test('arbitrarily different neighbour levels share identical boundary samples', () => {
  const cells = 8, count = cells + 1;
  const h = offset => Float32Array.from({ length: count ** 2 }, (_, i) =>
    Math.sin((i % count + offset) * .2) + Math.cos(Math.floor(i / count) * .3));
  const a = createBoundaryLockedGridLods({ cells, spacing: 1, heights: h(0) });
  const b = createBoundaryLockedGridLods({ cells, spacing: 1, heights: h(cells) });
  const edge = (mesh, x) => {
    const points = [];
    for (let i = 0; i < mesh.vertexCount; i++) if (mesh.positions[i * 3] === x)
      points.push([mesh.positions[i * 3 + 2], mesh.positions[i * 3 + 1]]);
    return points.sort((a, b) => a[0] - b[0]);
  };
  for (const left of a.levels) for (const right of b.levels)
    assert.deepEqual(edge(a.copyMesh(left.id), cells / 2), edge(b.copyMesh(right.id), -cells / 2));
  const mismatched = h(cells); mismatched[count * 4] += .125;
  const broken = createBoundaryLockedGridLods({ cells, spacing: 1, heights: mismatched });
  assert.notDeepEqual(edge(a.copyMesh('stride-8'), cells / 2), edge(broken.copyMesh('stride-8'), -cells / 2));
});

test('stitched triangle field remains within its independent positional certificate', () => {
  const cells = 8, heights = Float32Array.from({ length: 81 }, (_, i) => Math.sin(i * 1.7) * 50);
  const lod = createBoundaryLockedGridLods({ cells, spacing: 1, heights });
  heights.fill(NaN);
  const reference = lod.copyMesh('stride-1');
  for (const level of lod.levels.slice(1)) {
    const mesh = lod.copyMesh(level.id);
    for (let z = -4; z <= 4; z += .125) for (let x = -4; x <= 4; x += .125)
      assert.ok(Math.abs(sampleMesh(reference, x, z) - sampleMesh(mesh, x, z)) <= level.errorMeters);
    mesh.positions.fill(NaN); mesh.indices.fill(0); mesh.sourceVertexIds.fill(0);
    assert.ok(lod.copyMesh(level.id).positions.every(Number.isFinite));
  }
  assert.doesNotThrow(() => createGeometryLodPolicy(lod.levels));
  assert.throws(() => lod.copyMesh('missing'));
});

test('topology negative control detects a removed triangle and full-patch maximum fan stays bounded', () => {
  const lod = createBoundaryLockedGridLods({ cells: 512, spacing: 16,
    heights: Float32Array.from({ length: 513 ** 2 }, (_, i) => i % 2 ? -1e7 : 1e7) });
  const mesh = lod.copyMesh('stride-512');
  assert.equal(mesh.triangleCount, 2048); topology(mesh, 512, 16);
  assert.throws(() => topology({ ...mesh, indices: mesh.indices.subarray(3) }, 512, 16));
  for (let i = 1; i < lod.levels.length; i++) {
    assert.ok(lod.levels[i].errorMeters >= lod.levels[i - 1].errorMeters);
    assert.ok(lod.levels[i].triangleCount <= lod.levels[i - 1].triangleCount);
  }
  for (const cells of [2, 4]) {
    const exact = createBoundaryLockedGridLods({ cells, spacing: .0000013,
      heights: Float32Array.from({ length: (cells + 1) ** 2 }, (_, i) => 1e6 + (i % 3 - 1) * .0625) });
    const a = exact.copyMesh('stride-1');
    for (const level of exact.levels.slice(1)) {
      const b = exact.copyMesh(level.id), half = exact.halfExtent;
      // Interior queries avoid confusing barycentric acceptance tolerance with
      // a geometric certificate at sub-micrometre outer-edge coordinates.
      for (let j = 1; j < 16; j++) for (let i = 1; i < 16; i++) {
        const x = -half + 2 * half * i / 16, z = -half + 2 * half * j / 16;
        assert.ok(Math.abs(sampleMesh(a, x, z) - sampleMesh(b, x, z)) <= level.errorMeters);
      }
    }
  }
});

test('actual retained field reduces geometry while preserving every boundary and source vertex', () => {
  const raw = gunzipSync(readFileSync(new URL('../docs/evidence/regular-grid-lod-frame217-20261105.f32.gz', import.meta.url)));
  assert.equal(createHash('sha256').update(raw).digest('hex'), '6bb9185bc2d7adc8d80ffca412fb11d67104ffc1c9769bcdaa63b673d72297bd');
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const heights = Float32Array.from({ length: raw.length / 4 }, (_, i) => v.getFloat32(i * 4, true));
  const lod = createBoundaryLockedGridLods({ cells: 256, spacing: 4, heights });
  assert.equal(lod.levels[0].triangleCount, 131072);
  assert.equal(lod.levels[1].triangleCount, 34296);
  assert.equal(lod.levels.at(-1).triangleCount, 1024);
  for (const id of ['stride-2', 'stride-16', 'stride-256']) {
    const mesh = lod.copyMesh(id); topology(mesh, 256, 4);
    for (let i = 0; i < mesh.vertexCount; i++) {
      const source = mesh.sourceVertexIds[i], x = source % 257, z = Math.floor(source / 257);
      assert.deepEqual(Array.from(mesh.positions.subarray(i * 3, i * 3 + 3)), [x * 4 - 512, heights[source], z * 4 - 512]);
    }
  }
});
