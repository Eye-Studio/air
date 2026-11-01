import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createPlanetMeshRayScene } from '../engine/terrain/planet-mesh-ray-scene.mjs';
import { planetSceneReference, analyzePlanetMeshSceneReport } from '../tools/planet-mesh-scene-fixture.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const bytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
function fixture() {
  const generation = 'two-chunk-synthetic';
  const meshes = [-4, -2].map(z => ({ generation, anchor: { x: 0, y: 0, z },
    positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]), indices: new Uint32Array([0, 1, 2]) }));
  const scene = createPlanetMeshRayScene({ generation, radius: 6371000, meshes });
  const frame = scene.frame({ x: 0, y: 0, z: 0 });
  const queries = [[.5, .5, 0, 10, 0, 0, -1, 0], [3, 3, 0, 10, 0, 0, -1, 0],
    [.5, .5, 0, 1, 0, 0, -1, 0], [.5, .5, 0, 10, 0, 0, 1, 0]];
  // Hand-authored: the second chunk wins at 2m, not chunk zero at 4m.
  const answers = [[2, .25, .25, 0, 1], [-1, 0, 0, -1, -1], [-1, 0, 0, -1, -1], [-1, 0, 0, -1, -1]];
  const descriptor = (file, a) => ({ file, bytes: a.byteLength, sha256: hash(bytes(a)) });
  const shader = '@compute @workgroup_size(1) fn main() {}\n';
  const spec = { name: 'two-chunk', count: queries.length, distanceTolerance: .005,
    rays: descriptor('rays.bin', Float32Array.from(queries.flat())),
    settings: descriptor('settings.bin', new Uint32Array([frame.nodeCount, 0, 0, 0])),
    nodes: descriptor('nodes.bin', frame.tlas), descriptors: descriptor('descriptors.bin', frame.descriptors) };
  const manifest = { schema: 1, source: { kind: 'synthetic' }, generation, chunkCount: 2,
    shaderSha256: hash(shader), geometry: descriptor('geometry.bin', scene.data), cases: [spec],
    barycentricTolerance: .001, limits: 'Synthetic analyzer contract only, not source quality or FPS.' };
  const built = { fixture: manifest, shader, cookMs: 0,
    references: [{ meshes, descriptors: frame.descriptors, queries, expected: answers }] };
  const report = { schema: 1, status: 'GPU_COMPLETE', phase: 'disposed', errors: [],
    fixtureSha256: hash(JSON.stringify(manifest, null, 2)), shaderSha256: manifest.shaderSha256,
    geometrySha256: manifest.geometry.sha256, cases: [{ name: spec.name, count: spec.count,
      omittedNonfinite: spec.count * 8,
      ...Object.fromEntries(['rays', 'settings', 'nodes', 'descriptors'].map(key => [key + 'Sha256', spec[key].sha256])),
      values: answers.flatMap((answer, i) => [...answer, 1234567, i, i === 0 ? 1 : 0]) }] };
  return { built, report };
}
function rejects(mutate, pattern) {
  const { built, report } = fixture(); mutate(report, built);
  const result = analyzePlanetMeshSceneReport(report, built);
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some(error => pattern.test(error)), JSON.stringify(result.errors));
}

test('non-BVH scene scanner matches hand-authored nearest, miss, clipped and reversed answers', () => {
  const { built } = fixture(), r = built.references[0];
  r.queries.forEach((q, i) => assert.deepEqual(planetSceneReference(r.meshes, r.descriptors, q), r.expected[i]));
  assert.deepEqual(planetSceneReference(r.meshes, r.descriptors, r.queries[0], 0, 0), [4, .25, .25, 0, 0]);
  assert.deepEqual(planetSceneReference(r.meshes, r.descriptors, r.queries[0], 1, 0), [2, .25, .25, 0, 1]);
});

test('authentic report shape with independently authored two-chunk answers passes', () => {
  const { built, report } = fixture(), before = structuredClone({ built, report });
  const result = analyzePlanetMeshSceneReport(report, built);
  assert.equal(result.status, 'PASS', JSON.stringify(result.errors));
  assert.deepEqual(result.rows, [{ name: 'two-chunk', hits: 1, misses: 3, maxDistanceError: 0 }]);
  assert.equal(result.chunkCount, 2);
  assert.deepEqual({ built, report }, before);
});

test('forged provenance, schema, incomplete/disposal and GPU error evidence reject', () => {
  for (const mutate of [r => r.schema = 2, r => delete r.status, r => r.status = 'RUNNING',
    r => r.phase = 'readback', r => delete r.phase, r => delete r.errors, r => r.errors = ['GPU error'],
    r => r.fixtureSha256 = '0'.repeat(64), r => r.shaderSha256 = '0'.repeat(64),
    r => r.geometrySha256 = '0'.repeat(64), r => r.cases = []]) rejects(mutate, /identity\/completion\/disposal/);
  rejects((r, b) => b.fixture.source.kind = 'forged', /identity\/completion\/disposal/);
  for (const key of ['rays', 'settings', 'nodes', 'descriptors']) {
    rejects(r => r.cases[0][key + 'Sha256'] = '0'.repeat(64), /payload\/controls/);
  }
});

test('omission controls, count, payload shape and poison values reject', () => {
  for (const mutate of [row => row.count--, row => row.name = 'other', row => delete row.omittedNonfinite,
    row => row.omittedNonfinite = 0, row => row.omittedNonfinite--, row => row.values.pop(),
    row => row.values[0] = NaN, row => row.values[0] = Infinity]) {
    rejects(r => mutate(r.cases[0]), /payload\/controls/);
  }
});

test('marker, index and any-hit agreement are required on both hit and miss rays', () => {
  for (const ray of [0, 1]) for (const [slot, value] of [[5, 0], [6, 99], [7, ray === 0 ? 0 : 1], [7, .5]]) {
    rejects(r => r.cases[0].values[ray * 8 + slot] = value, /markers\/anyhit/);
  }
});

test('wrong chunk, triangle id, farther hit and barycentric attributes reject', () => {
  rejects(r => r.cases[0].values[4] = 0, /triangle attributes/);
  rejects(r => r.cases[0].values.splice(0, 5, 4, .25, .25, 0, 0), /nearest hit/);
  for (const chunk of [-1, .5, 2]) rejects(r => r.cases[0].values[4] = chunk, /nearest hit/);
  for (const tri of [-1, .5, 1, 999]) rejects(r => r.cases[0].values[3] = tri, /nearest hit/);
  for (const [u, v] of [[-.1, .25], [.25, -.1], [.8, .8], [.1, .1]]) {
    rejects(r => r.cases[0].values.splice(1, 2, u, v), /triangle attributes/);
  }
});

test('false miss, false hit and malformed miss sentinel reject', () => {
  rejects(r => r.cases[0].values.splice(0, 5, -1, 0, 0, -1, -1), /nearest hit/);
  for (const answer of [[2, .25, .25, 0, 1], [-1, .1, 0, -1, -1],
    [-1, 0, 0, 0, -1], [-1, 0, 0, -1, 0], [0, 0, 0, -1, -1]]) {
    rejects(r => r.cases[0].values.splice(8, 5, ...answer), /falsehit/);
  }
});
