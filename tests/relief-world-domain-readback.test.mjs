import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { buildReliefWorldDomainStage } from '../tools/relief-world-domain-stage.mjs';
import { createReliefWorldDomainCases, analyzeReliefWorldDomainReadback } from '../tools/relief-world-domain-cases.mjs';
const base = new URL('../docs/evidence/', import.meta.url), root = new URL('relief-world-domain-gpu-20261107/', base);
const sha = b => createHash('sha256').update(b).digest('hex');
const unzip = (path, max = 2 * 1024 * 1024) => gunzipSync(readFileSync(path), { maxOutputLength: max });
test('actual world-ray GPU envelopes reproduce with arithmetic and changed-world controls', () => {
  const bytes = unzip(new URL('report.json.gz', root));
  assert.equal(sha(bytes), 'e35d527b7207347e043fadfee3396b4a0b2b7f97d5c11c04f0db364a5bf1ce0a');
  const report = JSON.parse(bytes), artifacts = new Map();
  assert.equal(report.ok, true); assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  assert.equal(report.adapterInfo.device, 'nvidia-geforce-rtx-3060-ti'); assert.equal(report.adapterInfo.isFallbackAdapter, false);
  for (const a of report.artifacts) {
    assert.match(a.name, /^[a-z-]+\.(bin|json)$/);
    const b = unzip(new URL(a.name + '.gz', root)); assert.equal(b.length, a.bytes); assert.equal(sha(b), a.sha256); artifacts.set(a.name, b);
  }
  assert.equal(artifacts.size, 10);
  const inputs = new Map();
  for (const [path, pin] of Object.entries(report.pins)) {
    assert.match(path, /^relief-[a-z-]+-\d{8}\/[a-z]+\.(?:json|bin)\.gz$/);
    const b = unzip(new URL(path, base)); assert.equal(sha(b), pin); inputs.set(path, b);
  }
  const cohort = JSON.parse(inputs.get('relief-segment-cover-20261106/cohort.json.gz'));
  const cases = JSON.parse(inputs.get('relief-geographic-observer-20261107/cases.json.gz'));
  const prepared = createReliefWorldDomainCases(cohort);
  assert.deepEqual(prepared.bytes, artifacts.get('inputs.bin'));
  const source = unzip(new URL('relief-texture-20261106/textureProbe.bin.gz', base), 21 * 1024 * 1024);
  assert.equal(sha(source), '1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b');
  const frame = Float32Array.from({ length: 32 }, (_, i) => source.readFloatLE((2695220 + 4 + i) * 4));
  assert.deepEqual(buildReliefWorldDomainStage(frame), JSON.parse(artifacts.get('stage.json')));
  assert.deepEqual(artifacts.get('frame.bin'), source.subarray((2695220 + 4) * 4, (2695220 + 36) * 4));
  const frameBytes = artifacts.get('frame.bin'), changedFrame = artifacts.get('changed-frame.bin');
  assert.deepEqual(changedFrame.subarray(0, 64), frameBytes.subarray(0, 64));
  assert.deepEqual(changedFrame.subarray(68), frameBytes.subarray(68));
  assert.equal(changedFrame.readFloatLE(64), Math.fround(frame[16] + 64));
  const altered = frame.slice(); altered[16] += 64;
  assert.equal(buildReliefWorldDomainStage(altered).code, buildReliefWorldDomainStage(frame).code);
  const result = analyzeReliefWorldDomainReadback(prepared, artifacts.get('normal.bin'),
    inputs.get('relief-geographic-observer-20261107/normal.bin.gz'), inputs.get('relief-geographic-observer-20261107/changed.bin.gz'), cases);
  assert.deepEqual(result, report.analysis);
  assert.equal(result.records, 2292); assert.equal(result.intervals, 2272); assert.equal(result.arithmeticControls, 4);
  assert.equal(result.positionSupported, 2284); assert.equal(result.coordinateSupported, 2254); assert.equal(result.coordinateUnresolved, 30);
  assert.equal(result.coreAdmittedIntervals, 2116); assert.equal(result.checkedPositionLanes, 32004); assert.equal(result.checkedCoordinateLanes, 21096);
  assert.equal(result.positionEscapes, 0); assert.equal(result.coordinateEscapes, 0);
  assert.deepEqual(artifacts.get('normal.bin'), artifacts.get('repeat.bin'));
  const first = new Map(); let changed = 0;
  prepared.rows.forEach((r, i) => {
    if (r.kind === 'invalid') return;
    const key = r.queryIndex + '/' + r.kind + '/' + r.leafIndex + '/' + (r.control ?? '');
    if (r.group === 'normal') first.set(key, i);
    else {
      const a = first.get(key), b = artifacts.get('normal.bin');
      assert.notEqual(b.readFloatLE(a * 48 + 4), b.readFloatLE(i * 48 + 4));
      assert.notEqual(b.readFloatLE(a * 48 + 20), b.readFloatLE(i * 48 + 20)); changed++;
    }
  });
  assert.equal(changed, 1142); assert.equal(report.changedPositionRecords, changed);
  let changedFrameCount = 0;
  const frameOutput = artifacts.get('frame-output.bin'), normal = artifacts.get('normal.bin');
  for (let i = 0; i < prepared.count; i++) {
    assert.ok(Array.from({ length: 12 }, (_, k) => frameOutput.readFloatLE(i * 48 + k * 4)).every(Number.isFinite));
    assert.deepEqual(frameOutput.subarray(i * 48, i * 48 + 32), normal.subarray(i * 48, i * 48 + 32));
    assert.deepEqual(frameOutput.subarray(i * 48 + 40, i * 48 + 48), normal.subarray(i * 48 + 40, i * 48 + 48));
    if (normal.readFloatLE(i * 48 + 28) === 1) {
      for (const lane of [32, 36]) {
        const a = normal.readFloatLE(i * 48 + lane), b = frameOutput.readFloatLE(i * 48 + lane);
        assert.notEqual(a, b); assert.ok(Math.abs(b - a - 64) <= 16 * 2 ** -23 * Math.max(1, Math.abs(a), Math.abs(a + 64)));
      }
      changedFrameCount++;
    } else assert.deepEqual(frameOutput.subarray(i * 48 + 32, i * 48 + 48), normal.subarray(i * 48 + 32, i * 48 + 48));
  }
  assert.equal(changedFrameCount, 2254); assert.equal(report.changedFrameRecords, changedFrameCount);
  for (let at = prepared.count * 48; at < frameOutput.length; at += 4) assert.equal(frameOutput.readUInt32LE(at), 0x7fc0a111);
  const zero = artifacts.get('zero-inputs.bin');
  for (let i = 0; i < prepared.count; i++) {
    assert.ok(zero.subarray(i * 32 + 16, i * 32 + 28).every(v => v === 0));
    assert.deepEqual(zero.subarray(i * 32, i * 32 + 16), prepared.bytes.subarray(i * 32, i * 32 + 16));
    assert.deepEqual(zero.subarray(i * 32 + 28, i * 32 + 32), prepared.bytes.subarray(i * 32 + 28, i * 32 + 32));
  }
  assert.ok(artifacts.get('zero.bin').subarray(0, prepared.count * 48).every(v => v === 0));
  for (let at = prepared.count * 48; at < artifacts.get('zero.bin').length; at += 4) assert.equal(artifacts.get('zero.bin').readUInt32LE(at), 0x7fc0a111);
  assert.equal(analyzeReliefWorldDomainReadback(prepared, artifacts.get('omitted.bin'),
    inputs.get('relief-geographic-observer-20261107/normal.bin.gz'), inputs.get('relief-geographic-observer-20261107/changed.bin.gz'), cases, { omitted: true }).omitted, true);
  const guard = JSON.parse(readFileSync(new URL('guard.json', root)));
  assert.equal(guard.profilerExit, 0); assert.equal(guard.failure, null); assert.deepEqual(guard.cleanupErrors, []);
  assert.equal(guard.diagnostic, 'relief-world-domain'); assert.equal(guard.clockPolicy, 'unaltered');
  for (const key of ['canRejectRay', 'performanceAccepted', 'timestamps']) assert.equal(report[key], false);
});
