import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createTerrainClippedVertexWGSL } from '../shaders/webgpu/terrain-clip-polygon.mjs';
import { createTerrainAnalyticCoverageWGSL } from '../shaders/webgpu/terrain-analytic-coverage.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const replacement = createTerrainClippedVertexWGSL();
const { source: canonical } = await loadRayTransport('specular');
const triangle = canonical.match(/^fn terrainIntersectTriangle\([\s\S]*?^\}/m)[0];
const original = createTerrainAnalyticCoverageWGSL(triangle);
const vertex = original.match(/@vertex fn terrainMeshVertex\([\s\S]*?^\}/m)[0];
const wrapped = original.replace(vertex, replacement);

test('replacement retains original flat geometry and only replaces the vertex stage', () => {
  assert.equal(createTerrainClippedVertexWGSL(), replacement);
  assert.equal(wrapped.split('@vertex fn terrainMeshVertex(').length, 2);
  assert.equal(wrapped.slice(wrapped.indexOf('struct TriangleHit')),
    original.slice(original.indexOf('struct TriangleHit')));
  assert.match(replacement, /out\.a = a; out\.b = b; out\.c = c;/);
  assert.match(replacement, /array<vec4f, 8>/);
  assert.match(replacement, /polygon = terrainClipPlane\(polygon, 0u\);/);
  assert.match(replacement, /polygon = terrainClipPlane\(polygon, 1u\);/);
  assert.match(replacement, /if \(p\.w > 0\.0\)/);
  assert.match(replacement, /let padding = 2\.0 \/ terrainView\.viewport\.zw;/);
  assert.doesNotMatch(replacement, /@group|@binding|enable |epsilon|1\.0e-/);
});

// Independent CPU geometry oracle, not execution/emulation of the emitted WGSL.
function clip(points) {
  for (const [plane, distance] of [p => p[2], p => p[3] - p[2]].entries()) {
    const result = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[(i + points.length - 1) % points.length], b = points[i];
      const da = distance(a), db = distance(b);
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db);
        const crossing = a.map((v, axis) => v + t * (b[axis] - v));
        crossing[2] = plane === 0 ? 0 : crossing[3];
        result.push(crossing);
      }
      if (db >= 0) result.push(b);
    }
    points = result;
  }
  return points;
}
const cases = [
  ['inside', [[-1, 0, 0.5, 1], [1, 0, 0.5, 1], [0, 1, 0.5, 1]], 3],
  ['outside z', [[0, 0, -1, 1], [1, 0, -2, 1], [0, 1, -3, 1]], 0],
  ['outside w-z', [[0, 0, 2, 1], [1, 0, 3, 1], [0, 1, 4, 1]], 0],
  ['near crossing', [[-1, 0, -1, 1], [1, 0, 0.5, 1], [0, 1, 0.5, 1]], 4],
  ['far crossing', [[-1, 0, 2, 1], [1, 0, 0.5, 1], [0, 1, 0.5, 1]], 4],
  ['both planes pentagon', [[-1, 0, -1, 1], [1, 0, 2, 1], [0, 1, 0.5, 1]], 5],
  ['behind eye', [[-1, 0, -2, -1], [1, 0, -2, -1], [0, 1, -2, -1]], 0],
  ['eye crossing', [[-1, 0, -1, -1], [1, 0, 0.5, 1], [0, 1, 0.5, 1]], 4],
  ['exact boundaries', [[-1, 0, 0, 1], [1, 0, 1, 1], [0, 1, 0.5, 1]], 3],
  ['zero-w origin', [[0, 0, 0, 0], [1, 0, 0.5, 1], [0, 1, 0.5, 1]], 3],
  ['tiny positive w', [[0, 0, 0, 2 ** -120], [1, 0, 0.5, 1], [0, 1, 0.5, 1]], 3],
];
for (const [name, points, count] of cases) {
  test(`independent CPU clipping: ${name}, forward and reverse Z`, () => {
    for (const input of [points, points.map(([x, y, z, w]) => [x, y, w - z, w])]) {
      const polygon = clip(input);
      assert.equal(polygon.length, count);
      assert.ok(polygon.length <= 5);
      for (const p of polygon) {
        assert.ok(p.every(Number.isFinite));
        assert.ok(p[2] >= 0 && p[3] - p[2] >= 0);
      }
    }
  });
}

test('independent CPU projected bounds use clipped geometry and one output pixel', () => {
  const points = [[-0.5, -0.5, -1, 1], [0.5, -0.5, 0.5, 1], [0, 0.5, 0.5, 1]];
  const polygon = clip(points);
  const projected = polygon.map(([x, y, , w]) => [x / w, y / w]);
  const viewport = [800, 400];
  const lo = viewport.map((size, axis) => Math.max(-1,
    Math.min(...projected.map(p => p[axis])) - 2 / size));
  const hi = viewport.map((size, axis) => Math.min(1,
    Math.max(...projected.map(p => p[axis])) + 2 / size));
  assert.ok(lo[0] > points[0][0], 'the rejected original corner must not enlarge bounds');
  for (let axis = 0; axis < 2; axis++) {
    assert.equal(lo[axis], Math.min(...projected.map(p => p[axis])) - 2 / viewport[axis]);
    assert.equal(hi[axis], Math.max(...projected.map(p => p[axis])) + 2 / viewport[axis]);
  }
});

test('replacement plus unchanged analytic fragment validates through actual Naga (not GPU)', {
  skip: !process.env.AIR_WGSL_VALIDATOR && 'AIR_WGSL_VALIDATOR not set; no builds permitted',
}, () => {
  const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
    input: wrapped, encoding: 'utf8', timeout: 30000, windowsHide: true,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr + String(result.error ?? ''));
  const invalid = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
    input: wrapped.replace('return p.z;', 'return unknownClipValue;'),
    encoding: 'utf8', timeout: 30000, windowsHide: true,
  });
  assert.notEqual(invalid.status, 0, 'validator must reject an invalid support function');
  assert.equal(invalid.error, undefined);
});
