import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { readFrame75AtmosphereCapture } from '../tools/authenticated-atmosphere-capture.mjs';
import { buildParentCallerKernels, buildParentSolarCallerFixture, buildParentSkySunKernels } from '../tools/parent-solar-caller-fixture.mjs';
import { buildParentSkySunFixture } from '../tools/parent-sky-sun-fixture.mjs';
import { join } from 'node:path';

const h = await loadRayTransport('specular');
const graph = h.manifest.buildSpecularTransportWGSL(h.ray, { maxSpheres: 32, worldGeometry: true,
  globalRelief: true, primaryWater: false, cloudTransport: false });
const source = graph.files['specular-solar-lighting.wgsl'];
const kernels = await buildParentCallerKernels(source);
const fn = (code, name) => h.window.EngineWgslModuleSelector.functionRange(code, name).text;
const sha = b => createHash('sha256').update(b).digest('hex');

test('full body caller pair keeps root, masking, field and terrain unchanged except narrow parent trace guard', () => {
  for (const name of ['intersectGlobalReliefDistance', 'globalReliefField', 'intersectGravityBody',
    'intersectGravityBodyDistanceHit', 'gravityBodySphereRootMasked', 'intersectTerrainPatch']) {
    assert.equal(fn(kernels.code, name), fn(source, name));
    assert.equal(fn(kernels.comparisonCode, name), fn(source, name));
  }
  assert.notEqual(fn(kernels.code, 'globalReliefTraceSample'), fn(kernels.comparisonCode, 'globalReliefTraceSample'));
  assert.match(kernels.comparisonCode, /fn parentERPDirectionalTrace\(/);
  assert.doesNotMatch(kernels.code, /fn parentERPDirectionalTrace\(/);
  for (const code of [kernels.code, kernels.comparisonCode]) {
    assert.match(code, /let body=intersectGravityBody\(ro,rd\)/);
    assert.match(code, /intersectTerrainPatch\(ro,rd,terrainExplicitRayMinT\(ro\),1.e12\)/);
    assert.match(code, /ro=uCamPos\(\)\+normalize\(uCamPos\(\)-uBodyCenter\(\)\)\*SURFACE_RAY_BIAS/);
    assert.match(code, /let pos=q.origin.xyz\+q.direction.xyz\*q.seedNormal.x/);
    assert.match(code, /rd=normalize\(u.sunDirIntensity.xyz\)/);
    const bindings = [...code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(m => m[1] + ':' + m[2]).sort();
    assert.deepEqual(bindings, ['0:0', '0:16', '0:18', '3:0', '3:1']);
    assert.match(code, /vec4f\(q.info.xy,f32\(id.x\),1234.0\)/);
  }
  assert.equal(fn(kernels.code, 'parentCallerMain'), fn(kernels.comparisonCode, 'parentCallerMain'));
});

test('caller/source collisions and unsupported policy changes fail before source admission', async () => {
  const sky = fn(source, 'getSkyColorInternal');
  for (const changed of [source + '\n@group(3) @binding(2) var<storage,read> other:array<f32>;',
    source.replace('const SURFACE_RAY_BIAS = 2.0;', 'const SURFACE_RAY_BIAS = 3.0;'),
    source.replace(sky, sky.replace('intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)', 'intersectGravityBody(uCamPos(), rd)')),
    source.replace('fn globalReliefTraceSample(', 'fn changedTrace(')]) {
    await assert.rejects(buildParentCallerKernels(changed));
  }
  await assert.rejects(buildParentCallerKernels(null));
  await assert.rejects(buildParentCallerKernels('x'.repeat(2 * 1024 * 1024 + 1)));
});

test('fixed capture reader rejects unauthenticated bytes before offsets and forbids shared storage', async () => {
  for (const bytes of [new Uint8Array(0), new Uint8Array(128), new Uint8Array(1024).fill(255)]) {
    assert.throws(() => readFrame75AtmosphereCapture(bytes), /Authenticated/);
  }
  assert.throws(() => readFrame75AtmosphereCapture(new Uint8Array(new SharedArrayBuffer(128))), /Shared/);
  await assert.rejects(buildParentSolarCallerFixture(new Uint8Array(4)));
});

test('remaining sky Sun kernels retain seeded path clipping, all12 sample positions and camera double bias', async () => {
  const pair = await buildParentSkySunKernels(source);
  for (const code of [pair.code, pair.comparisonCode]) {
    const entry = fn(code, 'parentCallerMain');
    assert.match(entry, /var pos=uCamPos\(\)\+localUp\*SURFACE_RAY_BIAS/);
    assert.match(entry, /if\(q.seedNormal.x>0.0\)\{pathEnd=min\(pathEnd,q.seedNormal.x\);\}/);
    assert.match(entry, /let fi=\(q.info.z\+0.5\)\/12.0/);
    assert.match(entry, /pos=uCamPos\(\)\+q.direction.xyz\*\(pathStart\+path\*fi\)/);
    assert.match(entry, /let ro=pos\+normalize\(pos-uBodyCenter\(\)\)\*SURFACE_RAY_BIAS/);
    assert.match(entry, /if\(path<=0.0001\)/);
    assert.equal(fn(code, 'intersectGlobalReliefDistance'), fn(source, 'intersectGlobalReliefDistance'));
  }
  assert.equal(fn(pair.code, 'parentCallerMain'), fn(pair.comparisonCode, 'parentCallerMain'));
  await assert.rejects(buildParentSkySunKernels(source.replace('let stepLen = path / 12.0;', 'let stepLen = path / 6.0;')), /integration policy drift/);
});

const actual = process.env.AIR_FRAME75_CAPTURE;
test('optional authenticated frame75 extraction preserves all actual caller bytes and artifact hashes', { skip: !actual }, async () => {
  const compressed = await readFile(actual), bytes = new Uint8Array(gunzipSync(compressed));
  const captured = readFrame75AtmosphereCapture(bytes), original = captured.sections.uniforms.slice();
  const backing = Buffer.alloc(bytes.length + 128); backing.set(bytes, 64);
  const bufferCapture = readFrame75AtmosphereCapture(backing.subarray(64, 64 + bytes.length));
  const ownedUniforms = Uint8Array.from(bufferCapture.sections.uniforms), ownedTerrain = Uint8Array.from(bufferCapture.sections.terrain);
  backing.fill(0);
  assert.deepEqual(bufferCapture.sections.uniforms, ownedUniforms);
  assert.deepEqual(bufferCapture.sections.terrain, ownedTerrain);
  bytes.fill(0); assert.deepEqual(captured.sections.uniforms, original);
  const pending = buildParentSolarCallerFixture(compressed); compressed.fill(0);
  const built = await pending;
  assert.equal(built.receipt.count, 7749);
  assert.deepEqual([0, 1, 2].map(c => built.receipt.queries.filter(q => q.caller === c).length), [913, 3418, 3418]);
  assert.equal(built.receipt.fixtureSHA256, sha(JSON.stringify(built.fixture)));
  assert.equal(built.receipt.codeSHA256, sha(built.fixture.code));
  assert.equal(built.receipt.comparisonCodeSHA256, sha(built.fixture.comparisonCode));
  assert.match(built.receipt.scope, /full terrain\/masking/);
  for (const [name, data] of Object.entries(built.inputs)) assert.equal(built.receipt.inputSHA256[name], sha(data));
  const rows = new Float32Array(built.inputs.queries.buffer);
  for (let i = 0; i < built.receipt.count; i++) {
    const q = built.receipt.queries[i];
    assert.equal(rows[i * 16 + 12], q.caller); assert.equal(rows[i * 16 + 13], q.index);
    const scratch = new DataView(captured.sections.scratch.buffer), leaf = q.index * 384 + 208;
    for (let k = 0; k < 3; k++) assert.equal(rows[i * 16 + 4 + k], scratch.getFloat32(leaf + 16 + k * 4, true));
  }
});

const bodyDirectory = process.env.AIR_PARENT_BODY_DIRECTORY;
test('optional remaining Sun fixture retains exact GPU clip seeds and every sample identity before awaiting',
  { skip: !actual || !bodyDirectory }, async () => {
    const compressed = await readFile(actual), load = async name => JSON.parse(await readFile(join(bodyDirectory, name + '.json'), 'utf8'));
    const report = await load('report'), receipt = await load('receipt'), fixture = await load('fixture');
    const originalWords = Uint32Array.from(report.words), floats = new Float32Array(originalWords.buffer);
    const reportSHA = sha(JSON.stringify(report)), fixtureSHA = receipt.fixtureSHA256;
    const pending = buildParentSkySunFixture(compressed, report, receipt, fixture);
    report.words.fill(0); receipt.fixtureSHA256 = '0'.repeat(64); compressed.fill(0);
    const built = await pending, rows = new Float32Array(built.inputs.queries.buffer);
    assert.equal(built.receipt.count, 10957);
    assert.equal(built.receipt.initialFixtureSHA256, fixtureSHA);
    assert.equal(built.receipt.initialReportSHA256, reportSHA);
    assert.equal(built.receipt.queries.filter(q => q.caller === 4).length, 1);
    for (let i = 0; i < 913; i++) for (let lane = 0; lane < 12; lane++) {
      const index = i * 12 + lane, q = built.receipt.queries[index];
      assert.equal(q.caller, 3); assert.equal(q.sampleIndex, lane);
      assert.equal(rows[index * 16 + 8], floats[i * 8]);
      assert.equal(rows[index * 16 + 12], 3); assert.equal(rows[index * 16 + 13], q.index);
      assert.equal(rows[index * 16 + 14], lane);
    }
  });
