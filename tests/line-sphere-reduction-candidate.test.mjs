import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync, rmSync, rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {CASE_COUNT, productionSphereBody, candidateSphereBody, createSphereReductionShader,
  verifySphereReduction, verifySphereRun} from '../tools/line-sphere-reduction-candidate.mjs';

function syntheticReadback() {
  const bytes = Buffer.alloc(CASE_COUNT * 16);
  for (let i = 0; i < CASE_COUNT; i++) {
    const n = i % 33, pattern = Math.floor(i / 33) % 8;
    const value = !n || [0, 5, 7].includes(pattern) ? 1 : pattern === 3 ? 0.25 : 0;
    bytes.writeFloatLE(value, i * 16); bytes.writeFloatLE(value, i * 16 + 4);
    bytes.writeUInt32LE(n, i * 16 + 8);
    bytes.writeUInt32LE(!n ? 0 : [1, 6].includes(pattern) ? 1
      : pattern === 4 ? Math.floor(n / 2) + 1 : n, i * 16 + 12);
  }
  return bytes;
}

test('sphere candidate adds only an exact-zero exit to the current production body', () => {
  const baseline = productionSphereBody(), candidate = candidateSphereBody();
  assert.equal(candidate.replace('\n    if (visibility == 0.0) { return 0.0; }', ''), baseline);
  assert.throws(() => candidateSphereBody(candidate), /unchanged visibility/);
  assert.throws(() => candidateSphereBody(baseline.replace('visibility = visibility *', 'visibility *= ')), /unchanged visibility/);
});

test('GPU fixture compares actual function bodies and keeps a near-zero negative control', () => {
  const shader = createSphereReductionShader();
  assert.match(shader, /fn baseline\(/);
  assert.match(shader, /fn candidate\(/);
  assert.equal((shader.match(/calls \+= 1u/g) ?? []).length, 2);
  assert.match(shader, /bitcast<u32>\(before\), bitcast<u32>\(after\)/);
  assert.match(createSphereReductionShader({negativeThreshold: true}), /visibility <= 0\.01/);
});

test('readback verifier rejects unwritten buffers, corrupt values and wrong length', () => {
  assert.throws(() => verifySphereReduction(Buffer.alloc(4)), /length/);
  assert.throws(() => verifySphereReduction(Buffer.alloc(CASE_COUNT * 16)), /Clear oracle case 0/);
  const bytes = Buffer.alloc(CASE_COUNT * 16);
  bytes.writeFloatLE(NaN, 0);
  assert.throws(() => verifySphereReduction(bytes), /Visibility/);
});

test('last-blocker call oracle rejects impossible early termination', () => {
  const bytes = syntheticReadback();
  assert.equal(verifySphereReduction(bytes).cases, CASE_COUNT);
  // Case68 has two spheres in the last-blocker pattern: both must be visited.
  bytes.writeUInt32LE(1, 68 * 16 + 12);
  assert.throws(() => verifySphereReduction(bytes), /Call-count mismatch case 68/);
});

test('run verifier binds output to source, shader and explicit backend', () => {
  const directory = mkdtempSync(join(tmpdir(), 'air-sphere-run-'));
  const hash = value => createHash('sha256').update(value).digest('hex');
  try {
    const shader = createSphereReductionShader(), bytes = syntheticReadback();
    const stdout = 'adapter=synthetic backend=vulkan wgpu_backend=Vulkan\n';
    writeFileSync(join(directory, 'probe.wgsl'), shader);
    writeFileSync(join(directory, 'output.bin'), bytes);
    writeFileSync(join(directory, 'stdout.log'), stdout);
    const fixture = {productionSourceSha256: hash(readFileSync(new URL('../shaders/webgpu/ray-line-lights.js', import.meta.url))),
      shaderSha256: hash(shader)};
    const run = {executableSha256: 'a'.repeat(64), shaderSha256: hash(shader),
      outputSha256: hash(bytes), stdoutSha256: hash(stdout), backend: 'vulkan', exitCode: 0};
    writeFileSync(join(directory, 'fixture.json'), JSON.stringify(fixture));
    const save = () => writeFileSync(join(directory, 'run.json'), JSON.stringify(run));
    save(); assert.equal(verifySphereRun(directory).cases, CASE_COUNT);
    run.shaderSha256 = 'b'.repeat(64); save();
    assert.throws(() => verifySphereRun(directory), /drift/);
    run.shaderSha256 = hash(shader); run.backend = 'unknown'; save();
    assert.throws(() => verifySphereRun(directory), /drift/);
    run.backend = 'dx12'; save();
    assert.throws(() => verifySphereRun(directory), /drift/);
    run.backend = 'vulkan'; save(); bytes[0] ^= 1;
    writeFileSync(join(directory, 'output.bin'), bytes);
    assert.throws(() => verifySphereRun(directory), /drift/);
  } finally {
    for (const name of ['probe.wgsl', 'output.bin', 'fixture.json', 'run.json', 'stdout.log']) rmSync(join(directory, name), {force: true});
    rmdirSync(directory);
  }
});
