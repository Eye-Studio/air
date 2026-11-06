import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, openSync, closeSync, readSync, readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { solarReliefCounterSource, solarReliefCounterCapture,
  analyzeSolarReliefCounters } from '../tools/specular-solar-relief-counters.mjs';

const hash = b => createHash('sha256').update(b).digest('hex');
const capture = process.env.AIR_SPECULAR_CAPTURE || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const { builder } = await loadRayTransport('specular');
const range = builder.functionRange;
let original;
if (existsSync(capture)) {
  const fd = openSync(capture, 'r');
  try {
    const header = Buffer.alloc(16);
    assert.equal(readSync(fd, header, 0, 16, 0), 16);
    assert.equal(header.subarray(0, 8).toString(), 'AIRSPC01');
    const json = Buffer.alloc(header.readUInt32LE(8));
    assert.equal(readSync(fd, json, 0, json.length, 16), json.length);
    original = JSON.parse(json);
  } finally { closeSync(fd); }
}
const solar = original?.manifest.stages.find(s => s.id === 'specularSolarLighting').code;
const compose = original?.manifest.stages.find(s => s.id === 'specularCompose').code;
const globals = '\nvar<private> solarTotalSteps: u32;\nvar<private> solarRootCalls: u32;\nvar<private> solarMaxSteps: u32;\nvar<private> solarCurrentSteps: u32;\n';
const reset = '  solarTotalSteps = 0u; solarRootCalls = 0u; solarMaxSteps = 0u; solarCurrentSteps = 0u;\n';
const publication = '\n  specularStageRecords[recordIndex].pad = f32(solarTotalSteps);\n  specularStageRecords[recordIndex].atmosphereDist = f32(solarRootCalls | (solarMaxSteps << 11u));';
const fn = (s, n) => range(s, n).text;

test('pinned Solar counters are reversible and change only root/main plus private counters', { skip: !solar }, () => {
  assert.equal(hash(solar), 'c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f');
  assert.equal(hash(compose), 'd337a1ca19d61f34a7cc6b1c739e8fb093e97031134a72842b1429f335717d57');
  const counted = solarReliefCounterSource(solar, range);
  assert.ok(counted.endsWith(globals));
  const restored = counted.slice(0, -globals.length).replace(reset, '').replace(publication, '')
    .replace('  solarRootCalls += 1u;\n  solarCurrentSteps = 0u;\n', '')
    .replace('    solarTotalSteps += 1u;\n    solarCurrentSteps += 1u;\n    solarMaxSteps = max(solarMaxSteps, solarCurrentSteps);\n', '');
  assert.equal(restored, solar);
  const names = s => [...s.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  assert.deepEqual(names(counted), names(solar));
  for (const n of names(solar).filter(n => !['specularMain', 'intersectGlobalReliefDistance'].includes(n))) {
    assert.equal(fn(counted, n), fn(solar, n), n);
  }
  const root = fn(counted, 'intersectGlobalReliefDistance'), main = fn(counted, 'specularMain');
  assert.ok(root.indexOf('solarRootCalls += 1u;') < root.indexOf('if (!globalReliefEnabled())'));
  assert.match(root, /let stepLimit = 1024;/);
  assert.match(root, /for \(var i = 0; i < stepLimit; i = i \+ 1\) \{\n    solarTotalSteps \+= 1u;/);
  assert.ok(main.indexOf(reset.trim()) > main.indexOf('base.applyReflection < 0.5'));
  assert.ok(main.indexOf(publication) > main.indexOf('specularSolarLight(leaf, false)'));
  for (const bad of [null, '', solar + '\n', solar.replace('let stepLimit = 1024;', 'let stepLimit = 1023;'), counted]) {
    assert.throws(() => solarReliefCounterSource(bad, range), /Audited Solar source required/);
  }
});

const payload = Buffer.from(Array.from({ length: 257 }, (_, i) => i & 255));
function encode(meta) {
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(16);
  header.write('AIRSPC01'); header.writeUInt32LE(json.length, 8); header.writeUInt32LE(payload.length, 12);
  return Buffer.concat([header, json, payload]);
}
const decode = bytes => JSON.parse(bytes.subarray(16, 16 + bytes.readUInt32LE(8)));
test('capture retains all metadata and payload except Solar/Compose code and qaDiagnostic', { skip: !original }, () => {
  const meta = structuredClone(original), input = encode(meta), snapshot = Buffer.from(input);
  const output = solarReliefCounterCapture(input, range), actual = decode(output);
  assert.deepEqual(input, snapshot);
  assert.equal(output.subarray(0, 8).toString(), 'AIRSPC01');
  assert.equal(output.readUInt32LE(12), payload.length);
  assert.equal(output.length, 16 + output.readUInt32LE(8) + payload.length);
  assert.deepEqual(output.subarray(16 + output.readUInt32LE(8)), payload);
  assert.equal(actual.qaDiagnostic.sourceSha256, hash(input));
  assert.equal(actual.qaDiagnostic.kind, 'dry-solar-relief-counts-v1');
  assert.deepEqual(actual.qaDiagnostic.channels, ['stepsLow11', 'stepsHigh', 'rootCalls', 'maximumStepsPerRoot']);
  assert.match(actual.qaDiagnostic.limits, /never quality or timing evidence/);
  for (const [i, stage] of actual.manifest.stages.entries()) {
    if (stage.id === 'specularSolarLighting') assert.equal(stage.code, solarReliefCounterSource(solar, range));
    else if (stage.id === 'specularCompose') {
      assert.notEqual(stage.code, compose);
      assert.match(stage.code, /f32\(steps & 2047u\), f32\(steps >> 11u\)/);
      assert.match(stage.code, /f32\(packed & 2047u\), f32\(packed >> 11u\)/);
      assert.match(stage.code, /select\(0u, u32\(specularStageRecords\[recordIndex\]\.atmosphereDist\),/);
    } else assert.equal(stage.code, meta.manifest.stages[i].code);
    stage.code = meta.manifest.stages[i].code;
  }
  delete actual.qaDiagnostic;
  assert.deepEqual(actual, meta);
  assert.throws(() => solarReliefCounterCapture(output, range), /Canonical dry capture required/);
  for (const id of ['specularSolarLighting', 'specularCompose']) {
    const bad = structuredClone(meta);
    bad.manifest.stages.find(s => s.id === id).code += '\n';
    assert.throws(() => solarReliefCounterCapture(encode(bad), range), /Audited (Solar|Compose) source required/);
  }
  for (const bad of [input.subarray(0, -1), Buffer.alloc(16)]) {
    assert.throws(() => solarReliefCounterCapture(bad, range), /Capture (extent|framing)/);
  }
});

// All legal channels are small integers, exactly representable in binary16.
function halfInteger(n) {
  if (!n) return 0;
  const e = Math.floor(Math.log2(n));
  return ((e + 15) << 10) | ((n / 2 ** e - 1) * 1024);
}
function pixels(tuples) {
  const b = Buffer.alloc(tuples.length * 8);
  tuples.forEach((p, i) => p.forEach((n, k) => b.writeUInt16LE(halfInteger(n), i * 8 + k * 2)));
  return b;
}
test('all bounded call/maximum pairs survive f32 storage and disjoint 11-bit unpacking', () => {
  for (let calls = 0; calls <= 2047; calls++) for (let maximum = 0; maximum <= 1024; maximum++) {
    const packed = calls | (maximum << 11);
    const stored = Math.fround(packed);
    if (stored !== packed || (stored & 2047) !== calls || (stored >>> 11) !== maximum) {
      assert.fail(`Lossy Solar counter pack: ${calls}/${maximum}`);
    }
  }
});
test('analyzer decodes exact low/high 11-bit steps and includes zero-step root calls', () => {
  const bytes = pixels([[0, 0, 0, 0], [0, 0, 14, 0], [2047, 0, 2, 1024], [0, 1, 2, 1024], [1024, 1023, 2047, 1024]]);
  const result = analyzeSolarReliefCounters(bytes, 5, 1);
  assert.deepEqual(result, { kind: 'dry-solar-relief-counts-v1', width: 5, height: 1,
    totalSteps: 2047 + 2048 + 1023 * 2048 + 1024, rootCalls: 2065, activePixels: 4,
    maxSteps: 1024, maxCalls: 2047, maxTotalSteps: 1023 * 2048 + 1024,
    sha256: hash(bytes), limits: result.limits });
  assert.match(result.limits, /No field\/cohort counts, image or timing acceptance/);
  for (let lo = 0; lo <= 2047; lo++) {
    const result = analyzeSolarReliefCounters(pixels([[lo, 0, 2, Math.min(lo, 1024)]]), 1, 1);
    assert.equal(result.totalSteps, lo);
  }
  for (let hi = 0; hi <= 1023; hi++) {
    assert.equal(analyzeSolarReliefCounters(pixels([[0, hi, 2047, hi ? 1024 : 0]]), 1, 1).totalSteps, hi * 2048);
  }
});
test('analyzer rejects invalid extents, nonfinite/fractional channels, and impossible relations', () => {
  const good = pixels([[0, 0, 0, 0]]);
  for (const [bytes, w, h] of [[new Uint8Array(8), 1, 1], [good, 0, 1], [good, 1, -1],
    [good, 1.5, 1], [good, NaN, 1], [good, Infinity, 1], [good, 1, 2],
    [Buffer.alloc(0), 4097, 4096], [good.subarray(0, 7), 1, 1]]) {
    assert.throws(() => analyzeSolarReliefCounters(bytes, w, h), /Exact bounded counter extent required/);
  }
  for (let channel = 0; channel < 4; channel++) for (const word of [0x7c00, 0xfc00, 0x7e00, 0x3800, 0x8001, 0xbc00]) {
    const bad = Buffer.from(good); bad.writeUInt16LE(word, channel * 2);
    assert.throws(() => analyzeSolarReliefCounters(bad, 1, 1), /Invalid Solar counter pixel 0/);
  }
  for (const tuple of [[2048, 0, 2, 1024], [0, 2048, 2047, 1024], [0, 0, 2048, 0],
    [1025, 0, 1, 1025], [2, 0, 1, 1], [1, 0, 1, 2], [1, 0, 0, 1], [0, 0, 0, 1]]) {
    assert.throws(() => analyzeSolarReliefCounters(pixels([tuple]), 1, 1), /Invalid Solar counter pixel 0/);
  }
});

const retained = process.env.AIR_SOLAR_COUNTER_OUTPUT || '.air-agents/specular-solar-counts-217-20261106/578691519b043f4749ef80d943416a6ac7965dd506772e4ea179f78d2002c75e-vulkan-repeat-00.rgba16float';
test('retained actual217 counter output matches recorded exact counts (no GPU execution)', { skip: !existsSync(retained) }, () => {
  const result = analyzeSolarReliefCounters(readFileSync(retained), 788, 559);
  assert.equal(result.sha256, 'f31a67d0a303209ddd769993b5ec9a1c1880d16cdff71b986b95024ad3aee52e');
  assert.deepEqual([result.totalSteps, result.rootCalls, result.activePixels, result.maxSteps, result.maxCalls, result.maxTotalSteps],
    [509967, 204623, 27004, 1024, 14, 1045]);
  const repeat = retained.replace('repeat-00', 'repeat-01');
  if (repeat !== retained && existsSync(repeat)) assert.deepEqual(readFileSync(repeat), readFileSync(retained));
});
