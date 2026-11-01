import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { meshTriangleReference, analyzePlanetMeshRayReport } from '../tools/planet-mesh-ray-fixture.mjs';
import { createPlanetMeshRayPacket } from '../engine/terrain/planet-mesh-ray-packet.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const bytes = array => new Uint8Array(array.buffer, array.byteOffset, array.byteLength);

function fixture() {
  // Triangle 0 is deliberately farther away in source order. Both cover (.5,.5).
  const mesh = {
    generation: 'synthetic-analysis-v1', anchor: { x: 6371000.125, y: 0, z: 0 },
    positions: new Float32Array([0, 0, -4, 2, 0, -4, 0, 2, -4,
      0, 0, -2, 2, 0, -2, 0, 2, -2]),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
  };
  const queries = [
    [.5, .5, 0, 10, 0, 0, -1, 0],
    [3, 3, 0, 10, 0, 0, -1, 0],
    [.5, .5, 0, 1, 0, 0, -1, 0],
    [.5, .5, 0, 10, 0, 0, 1, 0],
  ];
  const oracle = [[2, .25, .25, 1], [-1, 0, 0, -1], [-1, 0, 0, -1], [-1, 0, 0, -1]];
  const packet = createPlanetMeshRayPacket(mesh);
  const descriptor = (file, array) => ({ file, bytes: array.byteLength, sha256: hash(bytes(array)) });
  const shader = `@group(0) @binding(0) var<storage, read_write> output: array<vec4f>;
@compute @workgroup_size(1) fn main() { output[0] = vec4f(2.0, 0.25, 0.25, 1.0); }
`;
  const spec = {
    name: 'synthetic-two-depths', count: queries.length, anchor: mesh.anchor, generation: mesh.generation,
    triangles: packet.triCount, nodeCount: packet.nodeCount,
    positionSha256: hash(bytes(mesh.positions)), indexSha256: hash(bytes(mesh.indices)),
    rays: descriptor('synthetic-rays.bin', Float32Array.from(queries.flat())),
    packet: descriptor('synthetic-bvh.bin', packet.data),
    settings: descriptor('synthetic-settings.bin', new Uint32Array([packet.nodeCount, packet.triangleOffset, 0, 0])),
  };
  const manifest = {
    schema: 1, source: { kind: 'synthetic', generation: mesh.generation }, shaderSha256: hash(shader), cases: [spec],
    gates: { distanceAbsoluteMeters: .005, distanceRelative: .000003, barycentricTolerance: .0001 },
    limits: 'Synthetic analyzer contract only; no GPU or canonical-field validation.',
  };
  const expected = { fixture: manifest, shader, references: [{ mesh, queries, expected: oracle, cookMs: 0 }] };
  const report = {
    schema: 1, status: 'GPU_COMPLETE', phase: 'disposed', errors: [], source: structuredClone(manifest.source),
    fixtureSha256: hash(JSON.stringify(manifest, null, 2)), shaderSha256: hash(shader),
    cases: [{ name: spec.name, count: spec.count, omittedWords: spec.count * 8, omittedNonfinite: spec.count * 8,
      packetSha256: spec.packet.sha256, raysSha256: spec.rays.sha256, settingsSha256: spec.settings.sha256,
      values: oracle.flatMap((hit, i) => [...hit, 1234567, i, queries[i][3], 1]) }],
  };
  return { expected, report };
}

function rejected(mutate, pattern) {
  const { report, expected } = fixture();
  mutate(report, expected);
  const result = analyzePlanetMeshRayReport(report, expected);
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some(error => pattern.test(error)), JSON.stringify(result.errors));
}

test('independent non-BVH scanner matches hand-authored near/far, miss, finite segment and reverse rays', () => {
  const { expected } = fixture(), ref = expected.references[0];
  for (let i = 0; i < ref.queries.length; i++) {
    assert.deepEqual(meshTriangleReference(ref.mesh.positions, ref.mesh.indices, ref.queries[i]), ref.expected[i]);
  }
  assert.deepEqual(meshTriangleReference(ref.mesh.positions, ref.mesh.indices, ref.queries[0], 0), [4, .25, .25, 0]);
  assert.deepEqual(meshTriangleReference(ref.mesh.positions, ref.mesh.indices, ref.queries[0], 1), [2, .25, .25, 1]);
  const boundary = ref.queries[0].slice(); boundary[3] = 2;
  assert.deepEqual(meshTriangleReference(ref.mesh.positions, ref.mesh.indices, boundary), [-1, 0, 0, -1],
    'strict finite endpoint excludes an exactly endpoint hit');
});

test('authentic report shape with independently authored answers passes', () => {
  const { report, expected } = fixture();
  const before = structuredClone({ report, expected });
  const result = analyzePlanetMeshRayReport(report, expected);
  assert.equal(result.status, 'PASS', JSON.stringify(result.errors));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.cases, [{ name: 'synthetic-two-depths', hits: 1, misses: 3,
    maxDistanceError: 0, triangles: 2, cookMs: 0 }]);
  assert.deepEqual({ report, expected }, before, 'analysis does not mutate supplied evidence');
});

test('forged fixture, shader, source and per-buffer identities are rejected', () => {
  for (const key of ['fixtureSha256', 'shaderSha256']) {
    rejected(report => report[key] = '0'.repeat(64), /identity/);
  }
  rejected(report => report.source.generation = 'forged', /identity/);
  rejected((report, expected) => expected.shader += '// changed shader', /identity/);
  rejected((report, expected) => expected.fixture.gates.distanceAbsoluteMeters = 100, /identity/);
  for (const key of ['packetSha256', 'raysSha256', 'settingsSha256']) {
    rejected(report => report.cases[0][key] = '0'.repeat(64), /payload\/controls/);
  }
});

test('missing completion, disposal and clean GPU error evidence are rejected', () => {
  for (const mutate of [
    report => delete report.status, report => report.status = 'RUNNING',
    report => delete report.phase, report => report.phase = 'readback',
    report => delete report.errors, report => report.errors = ['validation failure'],
    report => report.schema = 2,
  ]) rejected(mutate, /Completion\/disposal\/GPU errors/);
});

test('case shape, poison output and omitted-dispatch control counters are required', () => {
  rejected(report => report.cases = [], /Case count/);
  for (const mutate of [
    row => row.name = 'other', row => row.count--,
    row => delete row.omittedWords, row => row.omittedWords--,
    row => delete row.omittedNonfinite, row => row.omittedNonfinite = 0,
    row => row.values.pop(), row => row.values[0] = NaN, row => row.values[0] = Infinity,
  ]) rejected(report => mutate(report.cases[0]), /payload\/controls/);
});

test('all four completion marker fields are checked for hit and miss rows', () => {
  for (const ray of [0, 1]) {
    for (const [slot, bad] of [[4, 1234566], [5, 99], [6, 999], [7, 0]]) {
      rejected(report => report.cases[0].values[ray * 8 + slot] = bad, /marker/);
    }
  }
});

test('false misses, false hits and malformed miss sentinels are rejected', () => {
  rejected(report => report.cases[0].values.splice(0, 4, -1, 0, 0, -1), /nearest hit/);
  for (const hit of [[2, .25, .25, 1], [-1, .1, 0, -1], [-1, 0, 0, 0], [0, 0, 0, -1]]) {
    rejected(report => report.cases[0].values.splice(8, 4, ...hit), /false hit/);
  }
});

test('a genuine farther triangle hit cannot masquerade as the nearest triangle', () => {
  rejected(report => report.cases[0].values.splice(0, 4, 4, .25, .25, 0), /nearest hit/);
  rejected(report => report.cases[0].values[3] = 0, /selected triangle/);
  rejected(report => report.cases[0].values[0] = 2.1, /nearest hit/);
});

test('invalid triangle ids and impossible or inconsistent barycentrics are rejected', () => {
  for (const tri of [-1, .5, 2, 999]) {
    rejected(report => report.cases[0].values[3] = tri, /nearest hit/);
  }
  for (const [u, v] of [[-.1, .25], [.25, -.1], [.8, .8]]) {
    rejected(report => report.cases[0].values.splice(1, 2, u, v), /barycentrics/);
  }
  rejected(report => report.cases[0].values.splice(1, 2, .1, .1), /selected triangle/);
});
