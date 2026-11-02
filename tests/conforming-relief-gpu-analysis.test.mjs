import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeConformingReliefGPU } from '../tools/conforming-relief-gpu-fixture.mjs';
import { analyzePlanetMeshSeedReport, hash } from '../tools/planet-mesh-seed-fixture.mjs';

function setup({ meshOffsets = [0, 0], readbackOffsets = [0, 0], meshX = 0 } = {}) {
  const radius = 1e6;
  const source = { radius, latitude: 0, longitude: 0, packetSha256: 'a'.repeat(64),
    pointSha256: 'b'.repeat(64), packetVersion: 3, verticalCrs: 3855,
    geometryMethod: 'conforming-canonical-local-v1' };
  const camera = { position: { x: 0, y: 0, z: radius + 10 }, right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 }, forward: { x: 0, y: 0, z: -1 }, fov: 55 };
  const meshes = meshOffsets.map(offset => ({
    positions: new Float32Array([-10 + meshX, -10, offset, 10 + meshX, -10, offset,
      -10 + meshX, 10, offset, 10 + meshX, 10, offset]),
    indices: new Uint32Array([0, 1, 2, 1, 3, 2]), anchor: { x: 0, y: 0, z: radius },
  }));
  const cases = ['near', 'far'].map((name, index) => {
    const mesh = meshes[index];
    const descriptor = field => ({ file: `${name}-${field}.bin`, bytes: mesh[field].byteLength,
      sha256: hash(new Uint8Array(mesh[field].buffer)) });
    return { name, camera, anchor: mesh.anchor, generation: source.packetSha256, generationMs: 1,
      maxPackingErrorMeters: 0, vertices: 4, triangles: 2,
      positions: descriptor('positions'), indices: descriptor('indices') };
  });
  const fixture = { schema: 1, source, width: 512, height: 384, shaderSha256: 'c'.repeat(64), cases };
  const relief = { sampleHeight: (lat, lon) => radius /
    (Math.cos(lat * Math.PI / 180) * Math.cos(lon * Math.PI / 180)) - radius };
  const report = { schema: 1, status: 'GPU_COMPLETE', errors: [], source: structuredClone(source),
    width: 512, height: 384, shaderSha256: fixture.shaderSha256, pipelineCreationMs: 1,
    controls: { omittedDrawRejected: true, omittedEncoderRejected: true,
      omittedDrawHits: 0, omittedEncoderNonfinite: 512 * 384 },
    cases: cases.map((spec, index) => {
      const samples = [];
      for (let y = 8; y < 384; y += 16) for (let x = 8; x < 512; x += 16) {
        const u = (x + .5 - 256) / 384 * Math.tan(55 * Math.PI / 360);
        const v = -(y + .5 - 192) / 384 * Math.tan(55 * Math.PI / 360);
        samples.push([x, y, 0, 0, 1, (10 - readbackOffsets[index]) * Math.hypot(u, v, 1)]);
      }
      return { spec: structuredClone(spec), uploadHostMs: 0, totalHits: 512 * 384, nonfinite: 0,
        samples, timingsMs: Array(32).fill(.1), encodeHostMs: Array(32).fill(0),
        fullReadbackSha256: 'd'.repeat(64) };
    }) };
  return { report, expected: { fixture, meshes, relief } };
}

test('matching packed planes pass both views without mutating inputs', () => {
  const { report, expected } = setup();
  const before = structuredClone({ report, fixture: expected.fixture, meshes: expected.meshes });
  const result = analyzeConformingReliefGPU(report, expected);
  assert.equal(result.status, 'PASS');
  for (const row of result.results) {
    assert.equal(row.sampledHits, 768);
    assert.equal(row.coverageMismatches, 0);
    assert.equal(row.depthMismatches, 0);
    assert.ok(row.maximumPackedDepthErrorMeters < 1e-10);
    assert.equal(row.packedDepthLimitMeters, .001);
    assert.equal(row.radialLimitMeters, .02);
  }
  assert.deepEqual({ report, fixture: expected.fixture, meshes: expected.meshes }, before);
});

test('canonical-looking readback rejects independently displaced packed geometry in either view', () => {
  for (const index of [0, 1]) {
    const meshOffsets = [0, 0]; meshOffsets[index] = -1;
    const { report, expected } = setup({ meshOffsets });
    assert.equal(analyzePlanetMeshSeedReport(report, expected).status, 'PASS');
    const result = analyzeConformingReliefGPU(report, expected), row = result.results[index];
    assert.equal(result.status, 'REJECT');
    assert.equal(row.pass, false);
    assert.equal(row.coverageMismatches, 0);
    assert.equal(row.depthMismatches, 768);
    assert.ok(row.maximumPackedDepthErrorMeters > .99);
    assert.ok(row.maxRadialErrorMeters < 1e-8);
    assert.equal(result.results[1 - index].pass, true);
  }
});

test('32 retained hits cannot conceal 736 sampled coverage dropouts in either view', () => {
  for (const index of [0, 1]) {
    const { report, expected } = setup();
    report.cases[index].samples.slice(32).forEach(sample => sample.splice(2, 4, 0, 0, 0, -1));
    report.cases[index].totalHits = 1024;
    assert.equal(analyzePlanetMeshSeedReport(report, expected).status, 'PASS');
    const result = analyzeConformingReliefGPU(report, expected);
    assert.equal(result.status, 'REJECT');
    assert.equal(result.results[index].sampledHits, 32);
    assert.equal(result.results[index].coverageMismatches, 736);
    assert.equal(result.results[index].depthMismatches, 0);
  }
});

test('GPU hits with no packed triangle anywhere fail closed with the diagnostic error', () => {
  const { report, expected } = setup({ meshX: 100 });
  assert.throws(() => analyzeConformingReliefGPU(report, expected), /no packed-triangle/);
});

test('far radial error of .03m rejects even when packed depth agrees and the old .5m gate passes', () => {
  const { report, expected } = setup({ meshOffsets: [0, .03], readbackOffsets: [0, .03] });
  assert.equal(analyzePlanetMeshSeedReport(report, expected).status, 'PASS');
  const result = analyzeConformingReliefGPU(report, expected), far = result.results[1];
  assert.equal(result.status, 'REJECT');
  assert.equal(result.results[0].pass, true);
  assert.equal(far.pass, false);
  assert.ok(far.maxRadialErrorMeters > .029 && far.maxRadialErrorMeters < .031);
  assert.equal(far.coverageMismatches, 0);
  assert.equal(far.depthMismatches, 0);
  assert.ok(far.maximumPackedDepthErrorMeters < .001);
});

test('fixed .001m packed depth tolerance applies even to the final sample in either view', () => {
  for (const index of [0, 1]) for (const error of [.0005, .0015]) {
    const { report, expected } = setup();
    report.cases[index].samples[767][5] += error;
    const result = analyzeConformingReliefGPU(report, expected), row = result.results[index];
    assert.equal(result.status, error < .001 ? 'PASS' : 'REJECT');
    assert.equal(row.depthMismatches, error < .001 ? 0 : 1);
    assert.equal(row.coverageMismatches, 0);
    assert.equal(row.packedDepthLimitMeters, .001);
    assert.ok(Math.abs(row.maximumPackedDepthErrorMeters - error) < 1e-10);
    assert.ok(row.maxRadialErrorMeters < .02);
  }
});
