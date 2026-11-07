import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, openSync, readSync, closeSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { observedSolarLongRootSource } from '../tools/solar-long-root-observer.mjs';
import { observedSolarRootArgumentsCapture, observedSolarRootArgumentsSource,
  observedSolarRootArgumentsComposeSource, analyzeSolarRootArguments } from '../tools/solar-root-arguments.mjs';

const path = fileURLToPath(new URL('../.air-agents/relief-wrap-217-20261106.airspc', import.meta.url));
const { builder } = await loadRayTransport('specular'), range = builder.functionRange;
const fn = (code, name) => range(code, name).text;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
let metadata;
if (existsSync(path)) {
  const fd = openSync(path, 'r');
  try {
    const header = Buffer.alloc(16);
    assert.equal(readSync(fd, header, 0, 16, 0), 16);
    assert.ok(header.readUInt32LE(8) <= 16 * 1024 * 1024);
    const json = Buffer.alloc(header.readUInt32LE(8));
    assert.equal(readSync(fd, json, 0, json.length, 16), json.length);
    metadata = JSON.parse(json);
  } finally { closeSync(fd); }
}
const captured = { skip: !metadata };
const solar = metadata?.manifest.stages[3].code, compose = metadata?.manifest.stages[4].code;
function halfByte(n) {
  assert.ok(Number.isInteger(n) && n >= 0 && n <= 255);
  if (!n) return 0;
  const e = Math.floor(Math.log2(n));
  return ((e + 15) << 10) | ((n / 2 ** e - 1) * 1024);
}
function words() {
  const raw = Buffer.alloc(88);
  const values = [-0, 2 ** -126, -(2 ** 60), 0.5, -0.25, 1, 1, 2, 3,
    4, 5, 1e30, -0, 6, 7, 8, 9, 3, 1024 | (1 << 11) | (6 << 15), 7 | (500 << 11), 0.01, 1e12];
  values.forEach((v, i) => raw.writeFloatLE(v, i * 4));
  raw.writeUInt32LE(1, 4); // Preserve a positive subnormal, not a decimal surrogate.
  return Array.from({ length: 22 }, (_, i) => raw.readUInt32LE(i * 4));
}
function encode(a = words(), b = words()) {
  const bytes = Buffer.alloc(788 * 559 * 8);
  for (const [packet, x] of [[a, 0], [b, 512]]) packet.forEach((word, i) => {
    for (let lane = 0; lane < 4; lane++) {
      bytes.writeUInt16LE(halfByte((word >>> (8 * lane)) & 255), ((256 * 788 + x + i) * 8) + lane * 2);
    }
  });
  return bytes;
}
function floatWord(value) {
  const raw = Buffer.alloc(4); raw.writeFloatLE(value); return raw.readUInt32LE();
}

test('strict byte protocol preserves exact f32 bits, signed zero, exponent ranges and metadata', () => {
  const expected = words(), result = analyzeSolarRootArguments(encode());
  for (const packet of result.packets) {
    assert.deepEqual(packet.words, expected);
    assert.deepEqual(packet.wordsHex, expected.map(n => '0x' + n.toString(16).padStart(8, '0')));
    assert.ok(Object.is(packet.origin[0], -0));
    assert.ok(Object.is(packet.initialTrace[3], -0));
    assert.equal(packet.origin[1], 2 ** -149);
    assert.deepEqual(packet.direction, [0.5, -0.25, 1]);
    assert.deepEqual([packet.initialT, packet.stateT, packet.proposedT], [1, 2, 3]);
    assert.deepEqual([packet.retries, packet.repeatedT, packet.acceptedAdvances], [3, 7, 500]);
    assert.deepEqual([packet.minT, packet.maxT], [Math.fround(0.01), Math.fround(1e12)]);
    assert.deepEqual(packet.status, { steps: 1024, sampleIndex: 0, terminationClass: 6, termination: 'budgetExhausted' });
    assert.equal(packet.numericHealth.allFinite, true);
  }
  assert.deepEqual(result.packets.map(p => p.sourceIndex), [236, 50479]);
  assert.deepEqual(result.packets.map(p => p.packetOrigin), [[0, 256], [512, 256]]);
  assert.equal(result.qualityAccepted, false);
  assert.equal(result.performanceAccepted, false);
});

test('nonfinite arguments/state are classified JSON-safely with payload bits intact', () => {
  const w = words(); w[0] = 0x7fc12345; w[9] = 0x7f800000; w[16] = 0xff800000;
  w[20] = 0x7fc54321; w[21] = 0x7f800000;
  const result = analyzeSolarRootArguments(encode(w)), packet = result.packets[0];
  assert.deepEqual(packet.numericHealth, { allFinite: false, originDirectionFinite: false,
    argumentRangeFinite: false, stateFinite: false,
    nonfiniteFields: ['origin.x', 'initialTrace.x', 'stateTrace.w', 'minT', 'maxT'] });
  assert.deepEqual([packet.origin[0], packet.initialTrace[0], packet.stateTrace[3]], [null, null, null]);
  assert.equal(packet.wordsHex[0], '0x7fc12345');
  assert.equal(packet.wordsHex[9], '0x7f800000');
  assert.equal(packet.wordsHex[16], '0xff800000');
  assert.equal(packet.wordsHex[20], '0x7fc54321');
  assert.equal(packet.wordsHex[21], '0x7f800000');
  assert.deepEqual([packet.minT, packet.maxT], [null, null]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)).packets[0].numericHealth, packet.numericHealth);
});

test('omissions, masks, byte-domain errors, nonfinite counters and impossible statuses reject', () => {
  for (const input of [Buffer.alloc(788 * 559 * 8), Buffer.alloc(1), new Uint8Array(788 * 559 * 8),
    Buffer.from(new SharedArrayBuffer(788 * 559 * 8))]) assert.throws(() => analyzeSolarRootArguments(input));
  for (const [offset, value] of [[0, 0x3c00], [(256 * 788 + 22) * 8, 0x3c00],
    [(256 * 788 + 534) * 8, 0x3c00], [256 * 788 * 8, 0x3800],
    [256 * 788 * 8, 0x5c00], [256 * 788 * 8, 0x7e00]]) {
    const bytes = encode(); bytes.writeUInt16LE(value, offset);
    assert.throws(() => analyzeSolarRootArguments(bytes), /publication|byte integer/);
  }
  for (const [index, value] of [[17, NaN], [17, 1025], [18, Infinity], [19, NaN],
    [18, 0], [18, 100 | (1 << 11) | (6 << 15)], [18, 1025 | (1 << 11) | (3 << 15)],
    [19, 1025], [19, 1024 << 11]]) {
    const w = words(); w[index] = floatWord(value);
    assert.throws(() => analyzeSolarRootArguments(encode(w)), /integer argument|counters\/status/);
  }
});

test('root additions reverse to the pinned existing observer; every other helper remains identical', captured, () => {
  const prior = observedSolarLongRootSource(solar, range), next = observedSolarRootArgumentsSource(solar, range);
  let root = fn(next, 'intersectGlobalReliefDistance');
  root = root.replace('  qaArgsCurrent = QaSolarArgsState();\n  qaArgsCurrent.ro = ro; qaArgsCurrent.rd = rd;\n  qaArgsCurrent.minT = minT; qaArgsCurrent.maxT = maxT;\n', '')
    .replace(/\n  qaArgsCurrent.initialT = t;\n  qaArgsCurrent.stateT = t;\n  qaArgsCurrent.proposedT = t;\n  qaArgsCurrent.initialTrace = trace;\n  qaArgsCurrent.stateTrace = trace;/, '')
    .replace(/\n    qaArgsCurrent.proposedT = tNext;\n    if \(bitcast<u32>\(tNext\) == bitcast<u32>\(t\)\) \{ qaArgsCurrent.repeatedT \+= 1u; \}/, '')
    .replace('      qaArgsCurrent.retries += 1u;\n', '')
    .replace(/\n    if \(bitcast<u32>\(t\) != bitcast<u32>\(qaArgsCurrent.stateT\)\) \{ qaArgsCurrent.acceptedAdvances \+= 1u; \}\n    qaArgsCurrent.stateT = t;\n    qaArgsCurrent.stateTrace = trace;/, '');
  assert.equal(root, fn(prior, 'intersectGlobalReliefDistance'));
  assert.equal(fn(next, 'qaLongFinish').replace('    qaArgsBest = qaArgsCurrent;\n', ''), fn(prior, 'qaLongFinish'));
  assert.match(fn(next, 'intersectGlobalReliefDistance'), /trace = nextTrace;\n    if \(bitcast<u32>\(t\)/);
  assert.match(fn(next, 'specularMain'), /qaArgsBest = QaSolarArgsState\(\);/);
  assert.match(fn(next, 'specularMain'), /leaf\.hit\.t = qaArgsBest\.minT;\n  specularStageRecords\[recordIndex\]\.leaf\.hit\.emission = qaArgsBest\.maxT;/);
  assert.match(solar.match(/struct Hit \{[\s\S]*?\n\}/)[0], /\bt: f32,/);
  assert.match(solar.match(/struct Hit \{[\s\S]*?\n\}/)[0], /\bemission: f32,/);
  const exceptions = new Set(['intersectGlobalReliefDistance', 'qaLongFinish', 'specularMain']);
  for (const match of prior.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if (!exceptions.has(match[1])) assert.equal(fn(next, match[1]), fn(prior, match[1]), match[1]);
  }
  assert.deepEqual([...next.matchAll(/@(?:group|binding|compute|workgroup_size)[^\n]*/g)].map(m => m[0]),
    [...solar.matchAll(/@(?:group|binding|compute|workgroup_size)[^\n]*/g)].map(m => m[0]));
  const entry = fn(observedSolarRootArgumentsComposeSource(compose, range), 'specularMain');
  assert.doesNotMatch(entry, /specularCompactMix|loadPrimaryHit|proCameraRay|textureLoad/);
  assert.match(entry, /pixel.y == 256/);
  assert.match(entry, /pixel.x < 22/);
  assert.match(entry, /pixel.x < 534/);
  assert.match(entry, /array<f32, 22>/);
  assert.match(entry, /let sourceIndex = select\(236u, 50479u, pixel.x >= 512\)/);
  assert.ok(entry.indexOf('sourceIndex < arrayLength') < entry.indexOf('let record ='));
  assert.ok(entry.indexOf('.base.applyReflection > 0.5') < entry.indexOf('let record ='));
  const reads = [...entry.matchAll(/record\.([\w.]+)/g)].map(m => m[1]);
  assert.deepEqual(reads, ['base.camPos.x', 'base.camPos.y', 'base.camPos.z', 'base.rd.x', 'base.rd.y', 'base.rd.z',
    'base.reflOrigin.x', 'base.reflOrigin.y', 'base.reflOrigin.z', 'base.reflDir.x', 'base.reflDir.y', 'base.reflDir.z',
    'leaf.ro.x', 'leaf.ro.y', 'leaf.ro.z', 'leaf.rd.x', 'leaf.rd.y', 'leaf.rd.z', 'pad', 'atmosphereDist',
    'leaf.hit.t', 'leaf.hit.emission']);
});

test('source/capture pins and selector boundaries fail closed before any untrusted edits', () => {
  const noRange = () => assert.fail('pin must precede extraction');
  for (const source of ['', 'fn fake() {}', 'var<private> qaArgsCurrent: f32;', solar && solar + '\n']) {
    assert.throws(() => observedSolarRootArgumentsSource(source, noRange));
    assert.throws(() => observedSolarRootArgumentsComposeSource(source, noRange));
  }
  for (const bytes of [null, Buffer.alloc(16), new Uint8Array(16), Buffer.from(new SharedArrayBuffer(16))]) {
    assert.throws(() => observedSolarRootArgumentsCapture(bytes, noRange), /Exact post-wrap/);
  }
});

test('one retained full-capture transform preserves payload, schedule and all nontarget stages', captured, () => {
  const bytes = readFileSync(path), before = sha(bytes), oldSize = bytes.readUInt32LE(8);
  const output = observedSolarRootArgumentsCapture(bytes, range), size = output.readUInt32LE(8);
  const meta = JSON.parse(output.subarray(16, 16 + size));
  assert.equal(sha(bytes), before);
  assert.equal(meta.qaDiagnostic.sourceSha256, before);
  assert.equal(output.readUInt32LE(12), bytes.readUInt32LE(12));
  assert.equal(sha(output.subarray(16 + size)), sha(bytes.subarray(16 + oldSize)));
  assert.equal(meta.qaDiagnostic.fieldOrder.length, 22);
  assert.deepEqual(meta.qaDiagnostic.fieldOrder.slice(17), ['retries', 'packedStatus', 'packedProgress', 'minT', 'maxT']);
  assert.deepEqual(meta.qaDiagnostic.targets.map(t => t.sourceIndex), [236, 50479]);
  assert.equal(meta.qaDiagnostic.offlineOnly, true);
  assert.equal(meta.qaDiagnostic.qualityAccepted, false);
  assert.equal(meta.manifest.stages[3].code, observedSolarRootArgumentsSource(solar, range));
  assert.equal(meta.manifest.stages[4].code, observedSolarRootArgumentsComposeSource(compose, range));
  meta.manifest.stages[3].code = solar; meta.manifest.stages[4].code = compose;
  delete meta.qaDiagnostic;
  assert.deepEqual(meta, metadata);
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe'].find(p => existsSync(p));
test('actual Naga validates argument Solar and byte-publishing Compose',
  { skip: !metadata || !validator || !existsSync(validator) }, () => {
    for (const code of [observedSolarRootArgumentsSource(solar, range), observedSolarRootArgumentsComposeSource(compose, range)]) {
      const result = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stdout + result.stderr);
    }
  });
