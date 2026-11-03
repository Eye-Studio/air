import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildRoughReflectionFixture } from '../tools/rough-reflection-fixture.mjs';
import { applyRoughReflectionRate, roughReflectionClassifierWGSL,
  roughReflectionReconstructionWGSL } from '../shaders/webgpu/rough-reflection-rate.mjs';

const { builder, manifest, ray } = await loadRayTransport('specular');
const build = primaryWater => manifest.buildSpecularTransportWGSL(ray, { primaryWater, maxSpheres: 32 });
const input = build(false);
const range = (source, name) => builder.functionRange(source, name);
const output = applyRoughReflectionRate(input, range);
const plain = value => JSON.parse(JSON.stringify(value));
const names = Object.keys(input.files);

test('experimental transform is explicit, immutable and retains the five-stage 384-byte ABI', () => {
  const before = JSON.stringify(input);
  applyRoughReflectionRate(input, range);
  assert.deepEqual(plain(build(false)), plain(input));
  assert.equal(JSON.stringify(input), before);
  assert.notEqual(output.files, input.files);
  assert.deepEqual(Object.keys(output.files), names);
  assert.equal(output.files[names[0]], input.files[names[0]]);
  for (const key of Object.keys(input.manifest)) {
    assert.deepEqual(plain(output.manifest[key]), plain(input.manifest[key]), key);
  }
  assert.equal(output.manifest.bytesPerPixel, 384);
  assert.equal(output.manifest.roughReflectionRate, 'coherent-2x2-experimental');
  assert.equal(build(false).manifest.roughReflectionRate, undefined);
});

test('writer stages read immutable headers/base only and share exactly one skip predicate', () => {
  assert.doesNotMatch(roughReflectionClassifierWGSL, /\.leaf\b|=\s*specularStageRecords\[[^\]]+\]\s*;/);
  for (const name of names.slice(1, 4)) {
    const main = range(output.files[name], 'specularMain').text;
    const gate = 'if (roughReflectionOwner(recordIndex) != recordIndex) { return; }';
    assert.equal(main.split(gate).length, 2, name);
    assert.ok(main.indexOf('recordIndex >= arrayLength') < main.indexOf(gate));
    assert.ok(main.indexOf(gate) < main.indexOf('let base =') || main.indexOf(gate) < main.indexOf('let leaf ='));
    assert.ok(output.files[name].includes(roughReflectionClassifierWGSL));
    assert.match(output.files[name], /@compute @workgroup_size\(8, 8\)\s+fn specularMain\(/);
    assert.doesNotMatch(output.files[name], /@compute[^}]*fn roughReflection/);
    assert.doesNotMatch(output.files[name], /fn roughReflectionReconstructedPixel/);
  }
});

test('compose reconstructs final RGB only, falling back to a qualified traced leader', () => {
  const code = output.files[names[4]];
  assert.ok(code.includes(roughReflectionClassifierWGSL));
  assert.ok(code.includes(roughReflectionReconstructionWGSL));
  const main = range(code, 'specularMain').text;
  assert.match(main, /specularCompactMix\(roughReflectionReconstructedPixel\(recordIndex\)\)/);
  const body = roughReflectionReconstructionWGSL;
  assert.ok(body.indexOf('if (owner == index)') < body.indexOf('pixel.leaf = specularStageRecords[owner].leaf'));
  assert.ok(body.indexOf('roughReflectionCompatible(pixel.base.primaryHit') < body.indexOf('let sample ='));
  assert.doesNotMatch(body, /pixel\.(?:base|atmosphereDist|isSpecular|usePassThrough)\s*=/);
  assert.match(body, /if \(total > 0\.0\) \{ pixel\.leaf\.color = color \/ total; \}/);
});

test('bounds precede record reads; tail, unidentified materials, visor and discontinuities remain full-rate', () => {
  const owner = range(roughReflectionClassifierWGSL, 'roughReflectionOwner').text;
  assert.ok(owner.indexOf('any(p >= extent)') < owner.indexOf('roughReflectionEligible(index)'));
  assert.match(owner, /quad\.x \+ 3u >= extent\.x \|\| quad\.y \+ 3u >= extent\.y/);
  assert.match(roughReflectionClassifierWGSL, /index >= arrayLength\(&specularStageRecords\)/);
  for (const guard of ['hit.isCharacter > 0.5 || hit.sphereId >= 0.0',
    'hit.isCharacter < 0.5 || hit.reflectivity <= 0.035',
    'hit.roughness >= 0.65', 'hit.isRing < 0.5', 'hit.isWater < 0.5',
    'hit.emission == 0.0', 'dot(a.normal, b.normal) >= 0.999',
    'base.useShaded != other.useShaded']) assert.ok(roughReflectionClassifierWGSL.includes(guard), guard);
});

test('capability, repeat application, source drift and invalid entry ranges fail closed', () => {
  for (const bad of [undefined, {}, build(true), output,
    { ...input, manifest: { ...input.manifest, bytesPerPixel: 1024 } },
    { ...input, manifest: { ...input.manifest, tileABI: null } }]) {
    assert.throws(() => applyRoughReflectionRate(bad, range), /Expected unmodified/);
  }
  for (const badRange of [null, { start: -1, end: 1, text: '' },
    { start: 0, end: NaN, text: '' }, { start: 0, end: 1, text: '/' }]) {
    assert.throws(() => applyRoughReflectionRate(input, () => badRange), /entry range drift/);
  }
  const changed = { ...input, files: { ...input.files,
    [names[4]]: input.files[names[4]].replace('specularCompactMix(specularStageRecords[recordIndex])', 'vec3f(0.0)') } };
  assert.throws(() => applyRoughReflectionRate(changed, range), /composition policy drift/);
  const attributes = { ...input, files: { ...input.files,
    [names[1]]: input.files[names[1]].replace('@compute @workgroup_size(8, 8)', '@compute @workgroup_size(16, 16)') } };
  assert.throws(() => applyRoughReflectionRate(attributes, range), /entry attributes drift/);
  assert.throws(() => applyRoughReflectionRate(input), /Expected unmodified/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('numeric fixture exercises changed ownership, small/partial tiles and undersized storage', async () => {
  const fixture = await buildRoughReflectionFixture();
  assert.equal(fixture.stride, 384);
  assert.equal(fixture.headerBytes, 208);
  assert.equal(fixture.cases.length, 7);
  assert.ok(fixture.cases.some(c => c.capacity < c.width * c.height));
  let followers = 0, changed = 0;
  for (const c of fixture.cases) {
    assert.equal(c.frames.length, 2);
    for (const frame of c.frames) {
      assert.equal(frame.records.length, c.capacity * 96);
      assert.equal(frame.expected.length, c.capacity * 4);
      assert.ok(frame.expected.every(Number.isFinite));
      followers += frame.followers;
    }
    for (let i = 3; i < c.frames[0].expected.length; i += 4) {
      changed += Number(c.frames[0].expected[i] !== c.frames[1].expected[i]);
    }
  }
  assert.ok(followers > 0);
  assert.ok(changed > 0);
  if (validator && existsSync(validator)) for (const input of fixture.shaders) {
    const result = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
test('all five actual production modules validate through Naga (not GPU or performance acceptance)', {
  skip: !validator || !existsSync(validator),
}, () => {
  for (const [name, source] of Object.entries(output.files)) {
    const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
  }
});
