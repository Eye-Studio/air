import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { buildDirectionalShadowFunnelFixture, parseOriginalDirectionalShadow } from '../tools/directional-shadow-funnel-fixture.mjs';
import { DIRECTIONAL_SHADOW_FUNNEL_WGSL } from '../tools/candidates/directional-shadow-funnel.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const oracleSource = readFileSync(new URL('./directional-shadow-funnel.test.mjs', import.meta.url), 'utf8');
const original = parseOriginalDirectionalShadow(oracleSource);
const fixture = await buildDirectionalShadowFunnelFixture();
const { builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const hash = text => createHash('sha256').update(text).digest('hex');

test('guarded literal parser rejects ambiguity, interpolation, source drift and oversized/non-string inputs without execution', () => {
  assert.equal(parseOriginalDirectionalShadow(oracleSource.replace(/\r?\n/g, '\r\n')), original);
  assert.equal(parseOriginalDirectionalShadow(oracleSource + '\nthrow Error("must never execute");'), original);
  for (const bad of [null, {}, 'x'.repeat(128 * 1024 + 1)]) {
    assert.throws(() => parseOriginalDirectionalShadow(bad), /Bounded/);
  }
  assert.throws(() => parseOriginalDirectionalShadow(''), /one plain/);
  assert.throws(() => parseOriginalDirectionalShadow(oracleSource + '\nconst ORIGINAL = `duplicate`;'), /one plain/);
  assert.throws(() => parseOriginalDirectionalShadow('const ORIGINAL = `${danger()}`;'), /one plain/);
  assert.throws(() => parseOriginalDirectionalShadow(oracleSource.replace('sampleCount = 10', 'sampleCount = 9')), /SHA-256 drift/);
  assert.throws(() => parseOriginalDirectionalShadow(oracleSource.replace('clamp(visibility, 0.0, 1.0)', 'clamp(visibility, 0.0, 0.9)')), /SHA-256 drift/);
});

test('one module retains exact independently captured old and candidate functions, with canonical float disk arithmetic', () => {
  const { source, provenance } = fixture;
  assert.equal(range(source, 'directionalShadowOld').text, original.replace('fn directionalShadow(', 'fn directionalShadowOld('));
  assert.equal(range(source, 'directionalShadowFunnel').text,
    DIRECTIONAL_SHADOW_FUNNEL_WGSL.replace('fn directionalShadow(', 'fn directionalShadowFunnel('));
  const context = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-shadow-sampling.js', import.meta.url), 'utf8'), context);
  const sampling = context.window.EngineShaderChunks.webgpuRay.createRayShadowSamplingWGSL();
  const expected = ['diskSample', 'diskBasis'].map(name => {
    const text = range(sampling, name).text;
    assert.equal(range(source, name).text, text);
    assert.equal((source.match(new RegExp(`\\bfn ${name}\\(`, 'g')) || []).length, 1);
    return text;
  }).join('\n\n');
  assert.equal(provenance.samplingSHA256, hash(expected));
  assert.equal(provenance.originalSHA256, hash(original));
  assert.equal(provenance.candidateSHA256, hash(DIRECTIONAL_SHADOW_FUNNEL_WGSL));
  assert.match(source, /normalize\(ds\) \* sqrt\(length\(ds\)\)/);
  assert.match(source, /normalize\(lightDir \+ \(diskRight \* d.x \+ diskUp \* d.y\) \* sunRadius\)/);
});

test('fixed case matrix covers all modes, enabled/disabled, receiver boundary, nonunit and polar directions, every stub scenario', async () => {
  assert.equal(fixture.caseCount, 1584); assert.equal(fixture.labels.length, 1584);
  const keys = new Set(fixture.labels.map(c => JSON.stringify([c.mode, c.receiver, c.enabled, c.scenario, c.direction])));
  assert.equal(keys.size, 1584, 'no duplicate labeled inputs');
  assert.deepEqual([...new Set(fixture.labels.map(c => c.mode))], [0, 0.4999999701976776, .5, 2.499999761581421, 2.5, 3]);
  assert.deepEqual([...new Set(fixture.labels.map(c => c.receiver))], [0, .5, 1]);
  assert.equal(fixture.labels.filter(c => c.enabled === 0).length, 792);
  assert.equal(fixture.labels.filter(c => c.enabled === 1).length, 792);
  for (let scenario = 0; scenario < 22; scenario++) {
    assert.equal(fixture.labels.filter(c => c.scenario === scenario).length, 72);
  }
  assert.ok(fixture.labels.some(c => c.direction[0] === 2 && c.direction[1] === .25));
  assert.ok(fixture.labels.some(c => c.direction[0] === 0 && c.direction[1] === 1));
  for (const category of ['box', 'sphere', 'body', 'character']) {
    assert.ok(fixture.labels.some(c => c.label.includes(category)));
  }
  const words = new Uint32Array([0x3c75c28e, 0x3c75c28f, 0x3c75c290]);
  const values = new Float32Array(words.buffer);
  assert.ok(values[0] < Math.fround(.015)); assert.equal(values[1], Math.fround(.015));
  assert.ok(values[2] > Math.fround(.015));
  assert.equal((fixture.source.match(/\bProbeCase\(/g) || []).length, fixture.caseCount);
  assert.deepEqual(await buildDirectionalShadowFunnelFixture(), fixture, 'fixture is deterministic and owns fresh labels');
});

test('result ABI stores both raw visibilities, separate counts/checksums and sentinels, with per-arm reset and tail guards', () => {
  assert.equal(fixture.schema, 1); assert.equal(fixture.workgroupSize, 32); assert.equal(fixture.workgroups, 50);
  assert.equal(fixture.resultVectorsPerCase, 2); assert.equal(fixture.resultStrideBytes, 32);
  assert.equal(fixture.resultByteLength, 50688);
  assert.deepEqual(fixture.resultLayout, ['visibilityBits', 'queryCount', 'orderChecksum', 'sentinel1234']);
  const main = range(fixture.source, 'checkMain').text;
  assert.match(main, /if \(gid.x >= CASE_COUNT\) \{ return; \}/);
  assert.match(main, /arrayLength\(&results\) < CASE_COUNT \* 2u/);
  assert.equal((main.match(/queryCount = 0u; orderChecksum = 2166136261u;/g) || []).length, 2);
  assert.match(main, /results\[gid.x \* 2u\] = vec4u\(bitcast<u32>\(oldVisibility\), queryCount, orderChecksum, 1234u\);/);
  assert.match(main, /results\[gid.x \* 2u \+ 1u\] = vec4u\(bitcast<u32>\(newVisibility\), queryCount, orderChecksum, 1234u\);/);
  assert.equal((fixture.source.match(/@group\(/g) || []).length, 1);
  assert.match(fixture.source, /@group\(0\) @binding\(0\) var<storage, read_write> results: array<vec4u>/);
  assert.doesNotMatch(fixture.source, /\batomic|workgroupBarrier|traceScene|globalRelief/);
});

test('geometry stubs are shared and explicit, recording ordered query kinds and all ray/extra argument bits', () => {
  const { source } = fixture;
  const queries = [['intersectBox', 1], ['intersectSphere', 2], ['directionalSphereBlock', 3],
    ['intersectGravityBody', 4], ['characterShadowBlocked', 5]];
  for (const [name, kind] of queries) {
    assert.equal((source.match(new RegExp(`\\bfn ${name}\\(`, 'g')) || []).length, 1);
    assert.ok(range(source, name).text.includes(`recordQuery(${kind}u,`));
  }
  const record = range(source, 'recordQuery').text;
  assert.match(record, /queryCount \+= 1u;/); assert.match(record, /checksumWord\(kind\)/);
  for (const name of ['ro.x', 'ro.y', 'ro.z', 'rd.x', 'rd.y', 'rd.z', 'extra.x', 'extra.y', 'extra.z', 'extra.w']) {
    assert.ok(record.includes(`checksumWord(bitcast<u32>(${name}))`));
  }
  assert.match(source, /scenario == 21u && rd.x > 0.0/);
  assert.match(source, /scenario == 20u && box.index == 1u/);
  assert.match(fixture.scope, /explicit geometry stubs; NOT whole geometry/);
  assert.ok(Object.isFrozen(fixture) && Object.isFrozen(fixture.labels) && Object.isFrozen(fixture.labels[0].direction));
});

const fallback = fileURLToPath(new URL('../../../native/target/debug/wgsl-validate.exe', new URL('../', import.meta.url)));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual complete diagnostic fixture compiles through Naga (not GPU execution)', { skip: !validator }, () => {
  const result = spawnSync(validator, [], { input: fixture.source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});
