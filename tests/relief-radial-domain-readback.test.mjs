import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createReliefWorldDomainCases } from '../tools/relief-world-domain-cases.mjs';
import { analyzeReliefRadialReadback, compactReliefWorldPrefix } from '../tools/relief-radial-readback.mjs';
import { probeReliefRadialDomain } from '../tools/probe-relief-radial-domain.mjs';
const base = new URL('../docs/evidence/', import.meta.url), root = new URL('relief-radial-domain-gpu-20261107/', base);
const unzip = url => gunzipSync(readFileSync(url), { maxOutputLength: 4 * 1024 * 1024 });
const reportBytes = unzip(new URL('report.json.gz', root)), report = JSON.parse(reportBytes);
const load = name => unzip(new URL(name + '.gz', root));
const prepared = createReliefWorldDomainCases(JSON.parse(unzip(new URL('relief-segment-cover-20261106/cohort.json.gz', base))));
const cases = JSON.parse(unzip(new URL('relief-geographic-observer-20261107/cases.json.gz', base)));
const normal = unzip(new URL('relief-geographic-observer-20261107/normal.bin.gz', base));
const changed = unzip(new URL('relief-geographic-observer-20261107/changed.bin.gz', base));
const analyze = raw => analyzeReliefRadialReadback(prepared, raw, normal, changed, cases);
test('actual GPU radial data retains pins, exact repetition, containment and frame controls', () => {
  assert.equal(createHash('sha256').update(reportBytes).digest('hex'), 'a005858199db79fcc04cc459a852524b788fac06ff7b8297c0dd37dd194cf38a');
  assert.equal(report.ok, true); assert.deepEqual(report.errors, []); assert.deepEqual(report.cleanupErrors, []);
  assert.equal(report.radialMode, true); assert.equal(report.adapterInfo.isFallbackAdapter, false);
  for (const a of report.artifacts) {
    const b = load(a.name); assert.equal(b.length, a.bytes); assert.equal(createHash('sha256').update(b).digest('hex'), a.sha256);
  }
  const raw = load('normal.bin'); assert.deepEqual(raw, load('repeat.bin'));
  assert.deepEqual(analyze(raw), report.radialAnalysis);
  assert.equal(report.radialAnalysis.checked, 10668); assert.equal(report.radialAnalysis.escapes, 0);
  assert.equal(report.radialAnalysis.supported, 2284); assert.equal(report.radialFrameChanged, 2284);
  assert.deepEqual(compactReliefWorldPrefix(raw, prepared.count), unzip(new URL('relief-world-domain-gpu-20261107/normal.bin.gz', base)));
  const frame = load('frame-output.bin'), height = load('height-output.bin'), mismatch = load('mismatch-output.bin');
  assert.deepEqual(compactReliefWorldPrefix(height, prepared.count), compactReliefWorldPrefix(raw, prepared.count));
  assert.deepEqual(compactReliefWorldPrefix(mismatch, prepared.count), compactReliefWorldPrefix(raw, prepared.count));
  for (let i = 0; i < prepared.count; i++) {
    assert.deepEqual(frame.subarray(i * 64 + 48, i * 64 + 64), raw.subarray(i * 64 + 48, i * 64 + 64));
    assert.ok(mismatch.subarray(i * 64 + 48, i * 64 + 64).every(v => v === 0));
    if (raw.readFloatLE(i * 64 + 56) === 1) {
      assert.equal(height.readFloatLE(i * 64 + 56), 1);
      assert.notEqual(height.readFloatLE(i * 64 + 48), raw.readFloatLE(i * 64 + 48));
      assert.notEqual(height.readFloatLE(i * 64 + 52), raw.readFloatLE(i * 64 + 52));
    }
  }
  assert.ok(load('zero.bin').subarray(0, prepared.count * 64).every(v => v === 0));
  for (const [raw, start] of [[load('normal.bin'), prepared.count * 64], [load('zero.bin'), prepared.count * 64], [load('omitted.bin'), 0]]) {
    for (let i = start; i < raw.length; i += 4) assert.equal(raw.readUInt32LE(i), 0x7fc0a111);
  }
  for (const name of ['frame-output.bin', 'height-output.bin', 'mismatch-output.bin', 'zero.bin']) {
    const bytes = load(name); compactReliefWorldPrefix(bytes, prepared.count);
    bytes.writeUInt32LE(0, prepared.count * 64 + 48);
    assert.throws(() => compactReliefWorldPrefix(bytes, prepared.count), /full tail poison/);
  }
});
test('malformed radial records, padding, flags, tails and extents fail closed', () => {
  const raw = load('normal.bin');
  for (const [offset, value] of [[48, NaN], [48, 1e9], [56, 2], [60, 1], [prepared.count * 64 + 48, 0]]) {
    const bad = Buffer.from(raw); bad.writeFloatLE(value, offset); assert.throws(() => analyze(bad));
  }
  assert.throws(() => compactReliefWorldPrefix(raw.subarray(0, -4), prepared.count));
  const bad = Buffer.from(raw); bad.writeFloatLE(-1e8, 48); bad.writeFloatLE(-1e8, 52);
  assert.ok(analyze(bad).escapes > 0);
  const empty = Buffer.from(raw);
  for (let i = 0; i < prepared.count; i++) empty.fill(0, i * 64 + 48, i * 64 + 64);
  assert.equal(analyze(empty).supported, 0); assert.equal(analyze(empty).checked, 0);
});
test('GPU radial composition preserves nonvacuous coverage without claiming saved work', () => {
  const result = probeReliefRadialDomain(fileURLToPath(root));
  assert.deepEqual(result, JSON.parse(load('field.json')));
  assert.equal(result.ok, true); assert.equal(result.model.normal.positiveIntervals, 21);
  assert.equal(result.overlap.positiveEvents, 1066); assert.equal(result.stepFieldEscapes, 0);
  assert.equal(result.performanceAccepted, false);
});
