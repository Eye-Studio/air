import test from 'node:test';
import assert from 'node:assert/strict';
import { triangulateConformingRectangles as triangulate } from '../engine/geometry/conforming-rectangles.mjs';

const rect = (minX, maxX, minY, maxY) => ({ minX, maxX, minY, maxY });

// Independent geometric and directed-edge oracle, not the helper's line maps.
function audit(rectangles, mesh) {
  const { coordinates: xy, indices, triangleOwners: owners, boundaryVertexCounts } = mesh;
  const edges = new Map(), areas = rectangles.map(() => 0), counts = rectangles.map(() => 0);
  const points = Array.from({ length: xy.length / 2 }, (_, i) => [xy[2 * i], xy[2 * i + 1]]);
  assert.equal(new Set(points.map(p => JSON.stringify(p))).size, points.length);
  assert.equal(indices.length, owners.length * 3);
  for (let t = 0; t < owners.length; t++) {
    const owner = owners[t], r = rectangles[owner];
    assert.ok(r);
    const ids = [...indices.slice(t * 3, t * 3 + 3)];
    const [a, b, c] = ids.map(i => points[i]);
    const twiceArea = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    assert.ok(twiceArea > 0, 'CCW, nondegenerate triangles');
    areas[owner] += twiceArea / 2;
    counts[owner]++;
    for (const [x, y] of [a, b, c]) {
      assert.ok(x >= r.minX && x <= r.maxX && y >= r.minY && y <= r.maxY);
    }
    for (let j = 0; j < 3; j++) {
      const u = ids[j], v = ids[(j + 1) % 3], key = `${u},${v}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
      const p = points[u], q = points[v];
      for (let k = 0; k < points.length; k++) {
        if (k === u || k === v) continue;
        const s = points[k];
        const cross = (q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]);
        const dot = (s[0] - p[0]) * (s[0] - q[0]) + (s[1] - p[1]) * (s[1] - q[1]);
        assert.ok(cross !== 0 || dot >= 0, 'no vertex strictly inside an unsplit edge');
      }
    }
  }
  for (const [key, count] of edges) {
    assert.equal(count, 1, 'no repeated directed edge');
    const [u, v] = key.split(',').map(Number);
    if (edges.has(`${v},${u}`)) continue;
    const p = points[u], q = points[v];
    const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const adjacent = rectangles.filter(r =>
      (mid[0] === r.minX || mid[0] === r.maxX) && mid[1] > r.minY && mid[1] < r.maxY ||
      (mid[1] === r.minY || mid[1] === r.maxY) && mid[0] > r.minX && mid[0] < r.maxX);
    assert.equal(adjacent.length, 1, 'unpaired edges must be exterior');
  }
  rectangles.forEach((r, i) => {
    const expected = (r.maxX - r.minX) * (r.maxY - r.minY);
    assert.ok(Math.abs(areas[i] - expected) <= expected * 1e-12);
    assert.equal(counts[i], boundaryVertexCounts[i]);
  });
}

test('unequal adaptive edge divisions conform on both axes with correct ownership', () => {
  const rectangles = [rect(-4, 0, -4, 0), rect(0, 2, -4, -3), rect(0, 2, -3, -1),
    rect(0, 2, -1, 0), rect(-4, -3, 0, 2), rect(-3, -1, 0, 2), rect(-1, 2, 0, 2)];
  const mesh = triangulate({ rectangles });
  assert.deepEqual([...mesh.boundaryVertexCounts], [8, 4, 4, 4, 4, 4, 5]);
  audit(rectangles, mesh);
});

test('tiny negative rectangles are not epsilon welded', () => {
  const s = 2 ** -100;
  const rectangles = [rect(-4 * s, -2 * s, -2 * s, 0), rect(-2 * s, 0, -2 * s, -s), rect(-2 * s, 0, -s, 0)];
  audit(rectangles, triangulate({ rectangles }));
});

test('near-coincident endpoints stay distinct and all collinear endpoints are adopted', () => {
  const a = 1, b = 1 + 4 * Number.EPSILON;
  const rectangles = [rect(0, 2, -1, 0), rect(0, a, 0, 1), rect(a, b, 0, 1), rect(b, 2, 0, 1)];
  const mesh = triangulate({ rectangles });
  audit(rectangles, mesh);
  assert.equal(mesh.boundaryVertexCounts[0], 6);
  const xOnSeam = [];
  for (let i = 0; i < mesh.coordinates.length; i += 2) {
    if (mesh.coordinates[i + 1] === 0) xOnSeam.push(mesh.coordinates[i]);
  }
  assert.deepEqual(xOnSeam.sort((x, y) => x - y), [0, a, b, 2]);
});

test('disconnected rectangles do not imply a global coverage proof', () => {
  const rectangles = [rect(-9, -8, 0, 1), rect(8, 9, 0, 1)];
  const mesh = triangulate({ rectangles });
  assert.deepEqual([...mesh.boundaryVertexCounts], [4, 4]);
  audit(rectangles, mesh);
});

test('detached typed arrays and frozen envelope; exact output caps', () => {
  const rectangles = [rect(0, 1, 0, 1)];
  const mesh = triangulate({ rectangles, maxVertices: 5, maxTriangles: 4 });
  assert.ok(Object.isFrozen(mesh));
  assert.ok(mesh.coordinates instanceof Float64Array);
  for (const key of ['indices', 'triangleOwners', 'boundaryVertexCounts']) assert.ok(mesh[key] instanceof Uint32Array);
  rectangles[0].maxX = 99;
  assert.equal(Math.max(...mesh.coordinates), 1);
  const next = triangulate({ rectangles: [rect(0, 1, 0, 1)] });
  mesh.coordinates[0] = 77;
  assert.notEqual(next.coordinates[0], 77);
  assert.throws(() => { mesh.indices = new Uint32Array(); }, TypeError);
  for (const caps of [{ maxVertices: 4 }, { maxTriangles: 3 }, { maxVertices: 0 }, { maxTriangles: 0 }]) {
    assert.throws(() => triangulate({ rectangles: [rect(0, 1, 0, 1)], ...caps }), RangeError);
  }
  assert.equal(triangulate({ rectangles: [], maxVertices: 0, maxTriangles: 0 }).indices.length, 0);
});

test('rejects invalid extents, nonfinite numbers, sparse/inherited/accessor data and budgets', () => {
  for (const rectangles of [null, {}, Array(1), Array(32769), [null], [rect(0, 0, 0, 1)],
    [rect(1, 0, 0, 1)], [rect(0, Infinity, 0, 1)], [rect(NaN, 1, 0, 1)],
    [rect('0', 1, 0, 1)], [rect(1, 1 + Number.EPSILON, 0, 1)],
    [rect(0, Number.MIN_VALUE, 0, 1)], [Object.create(rect(0, 1, 0, 1))]]) {
    assert.throws(() => triangulate({ rectangles }));
  }
  let invoked = false;
  const accessor = rect(0, 1, 0, 1);
  Object.defineProperty(accessor, 'minX', { get() { invoked = true; return 0; } });
  assert.throws(() => triangulate({ rectangles: [accessor] }), TypeError);
  const array = [];
  Object.defineProperty(array, '0', { get() { invoked = true; return rect(0, 1, 0, 1); } });
  assert.throws(() => triangulate({ rectangles: array }), TypeError);
  assert.equal(invoked, false);
  for (const key of ['maxVertices', 'maxTriangles']) {
    for (const value of [-1, 1.5, NaN, Infinity, '5', null, 2 ** 32]) {
      assert.throws(() => triangulate({ rectangles: [], [key]: value }), RangeError);
    }
    const options = { rectangles: [] };
    Object.defineProperty(options, key, { get() { invoked = true; return 100; } });
    assert.throws(() => triangulate(options), TypeError);
    const inherited = Object.assign(Object.create({ [key]: 100 }), { rectangles: [] });
    assert.throws(() => triangulate(inherited), TypeError);
  }
  assert.equal(invoked, false);
  assert.throws(() => triangulate(), TypeError);
});

test('overflow-safe midpoint and dense maximum-size input', () => {
  const huge = triangulate({ rectangles: [rect(-Number.MAX_VALUE, Number.MAX_VALUE, -1, 1)] });
  assert.equal(huge.coordinates.at(-2), 0);
  const rectangles = Array.from({ length: 32768 }, (_, i) => rect(i, i + 1, 0, 1));
  const mesh = triangulate({ rectangles, maxVertices: 100000 });
  assert.equal(mesh.coordinates.length / 2, 98306);
  assert.equal(mesh.triangleOwners.length, 131072);
  assert.equal(mesh.triangleOwners.at(-1), 32767);
});
