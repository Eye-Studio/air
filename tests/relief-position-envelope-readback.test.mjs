import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { boundReliefPositionF32 } from '../tools/relief-position-envelope.mjs';
import { probeCapturedPositionEnvelopes } from '../tools/probe-relief-position-envelope.mjs';

// Consistency replay of retained GPU coordinates; no GPU execution or arithmetic proof.
const evidence = new URL('../docs/evidence/', import.meta.url);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const load = (path, max = 2 * 1024 * 1024) => gunzipSync(readFileSync(new URL(path, evidence)), { maxOutputLength: max });
const raw = load('relief-position-envelope-20261107/report.json.gz', 3 * 1024 * 1024);
const report = JSON.parse(raw);
const pins = {
  'cases.json': 'b8803d45d312cc6d705d7179aa8380132712b40cb12ca711d1ddcbb42c2c10ae',
  'inputs.bin': 'dd2c40ee6d365e9ac4e7e43c0e0a27d357f530388754a72e1b8f22e267a47370',
  'normal.bin': '8888c264cdab8a5b09ccc3a40db0d3f354fa851790483182e27024c735526ceb',
};
const sourcePins = {
  'relief-position-envelope.mjs': 'a6af4bd3107f6ea22e1588bab88fe9876aa2961f844649572c81aa9e4bbf7f9a',
  'composed-height-interval.mjs': 'd55ff3bc4cc200d69c3ec1bf98d65ec81825ead8ad26cd971a63a8430a143407',
};
const buffers = Object.fromEntries(Object.keys(pins).map(name => [name, load(`relief-segment-observer-20261107/${name}.gz`)]));
const cohortRaw = load('relief-segment-cover-20261106/cohort.json.gz', 1024 * 1024);
assert.equal(sha(cohortRaw), 'be15f6047752f60ccab71aa8f9ce4e7109fb98c0356246cec43a263deac15e8d');
const cohort = JSON.parse(cohortRaw), cases = JSON.parse(buffers['cases.json']);
// Once only. This calls the same helper, so agreement is consistency, not independent proof.
const replay = JSON.parse(JSON.stringify(probeCapturedPositionEnvelopes()));
const flags = ['canRejectRay', 'portableWgslCertificate', 'fieldCertificate', 'performanceAccepted'];
function closedBox(minimum, maximum) {
  for (const values of [minimum, maximum]) assert.ok(Array.isArray(values) && values.length === 3
    && values.every(v => Number.isFinite(v) && Math.fround(v) === v), 'finite F32 box vector');
  for (let lane = 0; lane < 3; lane++) assert.ok(minimum[lane] <= maximum[lane], 'ordered closed box');
}

function verify(r = report, b = buffers) {
  assert.deepEqual(r.pins, pins, 'fixed input/output/cases pins');
  assert.deepEqual(r.sourcePins, sourcePins, 'fixed source pins');
  assert.equal(r.sourcePinEncoding, 'UTF-8 with CRLF normalized to LF');
  for (const [name, pin] of Object.entries(sourcePins)) {
    const text = readFileSync(new URL('../tools/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    assert.equal(sha(text), pin, 'actual normalized source SHA');
  }
  assert.deepEqual(Object.keys(b).sort(), Object.keys(pins).sort());
  for (const [name, pin] of Object.entries(pins)) {
    assert.ok(Buffer.isBuffer(b[name]), 'raw Buffer type'); assert.equal(sha(b[name]), pin, 'fixed raw artifact SHA');
  }
  assert.equal(b['inputs.bin'].length, 5334 * 32); assert.equal(b['normal.bin'].length, 5338 * 16);
  assert.equal(b['cases.json'].length, 1940808); assert.equal(cases.length, 5334);
  for (const key of flags) assert.equal(r[key], false, 'position-only flag');
  assert.equal(r.samples, 5334); assert.equal(r.scalarPositions, 16002); assert.equal(r.boxes.length, 5334);
  let escaped = 0, maximumWidth = 0, maximumError = 0;
  const rows = new Map(cohort.results.map(row => [row.index, row]));
  r.boxes.forEach((box, index) => {
    const sample = cases[index], at = index * 32;
    const origin = [0, 4, 8].map(offset => b['inputs.bin'].readFloatLE(at + offset));
    const direction = [16, 20, 24].map(offset => b['inputs.bin'].readFloatLE(at + offset));
    const t = b['inputs.bin'].readFloatLE(at + 12);
    assert.deepEqual(origin, sample.origin, 'exact packed origin'); assert.deepEqual(direction, sample.direction, 'exact packed direction');
    assert.equal(t, sample.parameter, 'exact packed parameter'); assert.equal(b['inputs.bin'].readUInt32LE(at + 28), 0, 'zero input padding');
    const row = rows.get(sample.queryIndex); assert.ok(row);
    assert.deepEqual(origin, row.ray.origin); assert.deepEqual(direction, row.ray.direction);
    if (sample.kind === 'leaf') {
      const leaf = row.cover.leaves[sample.leafIndex]; assert.ok(leaf && leaf.reason !== 'budget');
      assert.deepEqual(sample.interval, leaf.interval); assert.ok(t >= leaf.interval[0] && t <= leaf.interval[1]);
    } else { assert.equal(sample.kind, 'hit-root-control'); assert.equal(t, row.expectedRoot); }
    assert.equal(box.index, index); assert.equal(box.queryIndex, sample.queryIndex);
    closedBox(box.minimum, box.maximum);
    const output = [0, 4, 8, 12].map(offset => b['normal.bin'].readFloatLE(index * 16 + offset));
    assert.ok(output.every(Number.isFinite), 'finite recorded output');
    assert.deepEqual(box.observed, output.slice(0, 3), 'observed coordinates equal retained raw output');
    for (let lane = 0; lane < 3; lane++) {
      escaped += Number(output[lane] < box.minimum[lane] || output[lane] > box.maximum[lane]);
      maximumWidth = Math.max(maximumWidth, box.maximum[lane] - box.minimum[lane]);
      maximumError = Math.max(maximumError, Math.abs(output[lane] - (origin[lane] + direction[lane] * t)));
    }
    const derived = boundReliefPositionF32({ origin, direction, minimumT: t, maximumT: t });
    for (const key of flags) assert.equal(derived[key], false);
    assert.deepEqual({ minimum: box.minimum, maximum: box.maximum }, derived.positionBox, 'source-recomputed point box consistency');
  });
  for (let at = 5334 * 16; at < b['normal.bin'].length; at += 4) assert.equal(b['normal.bin'].readUInt32LE(at), 0x7fc0a111, 'four untouched output tail records');
  assert.equal(escaped, 0); assert.equal(r.escapedScalarPositions, escaped);
  assert.equal(maximumWidth, .03125); assert.equal(r.maximumPointEnvelopeWidth, maximumWidth);
  assert.equal(maximumError, .011415138840675354); assert.equal(r.maximumObservedError, maximumError);
  assert.equal(r.segments.length, 1136);
  let next = 0;
  for (const row of cohort.results) row.cover.leaves.forEach((leaf, leafIndex) => {
    const segment = r.segments[next++];
    assert.equal(segment.queryIndex, row.index); assert.equal(segment.leafIndex, leafIndex);
    assert.deepEqual(segment.interval, leaf.interval, 'whole-leaf closed interval');
    closedBox(segment.positionBox.minimum, segment.positionBox.maximum);
    const expected = boundReliefPositionF32({ origin: row.ray.origin, direction: row.ray.direction,
      minimumT: leaf.interval[0], maximumT: leaf.interval[1] });
    assert.deepEqual(segment.positionBox, expected.positionBox, 'source-recomputed whole-leaf box consistency');
  });
  assert.equal(next, 1136);
  assert.deepEqual(r, replay, 'detached deterministic probe replay');
}

test('fixed retained report checksum and source/input pins match, with no new GPU work', () => {
  assert.equal(raw.length, 2522045);
  assert.equal(sha(raw), '22e972d95deae29029c09dc852622bee9c9e48d8159cf8d3ed227d7b2d4c20fa');
  assert.deepEqual(report.sourcePins, sourcePins); assert.deepEqual(report.pins, pins);
});

test('all retained points and whole-leaf boxes match decoded tuples, observed coordinates and deterministic helper replay', () => {
  verify();
  assert.equal(report.segments.length, 1136); assert.equal(report.boxes.length, 5334);
});

function reject(edit, pattern) {
  const r = structuredClone(report); edit(r);
  // Reserialized mutants bypass the baseline raw-report checksum check.
  assert.throws(() => verify(JSON.parse(JSON.stringify(r))), pattern);
}
test('inverted, widened and narrowed boxes cannot masquerade as the source-derived enclosure', () => {
  reject(r => { r.boxes[0].minimum[0] = r.boxes[0].maximum[0] + 1; }, /ordered closed box/);
  reject(r => { r.boxes[0].minimum[0] -= 1; }, /point box consistency/);
  reject(r => { r.boxes.at(-1).minimum[0] = r.boxes.at(-1).maximum[0]; }, /point box consistency/);
  reject(r => { r.segments[0].positionBox.maximum[0] += 1; }, /whole-leaf box consistency/);
  reject(r => { r.segments[0].interval[1] -= 1; }, /closed interval/);
});

test('changed observed coordinates, summary, identity and certificate claims reject', () => {
  reject(r => { r.boxes[0].observed[0] += 1; }, /retained raw output/);
  for (const edit of [r => { r.maximumPointEnvelopeWidth *= 2; }, r => { r.maximumObservedError = 0; },
    r => { r.escapedScalarPositions = 1; }, r => { r.scalarPositions--; },
    r => { r.boxes[0].queryIndex++; }, r => { r.fieldCertificate = true; },
    r => { r.portableWgslCertificate = true; }, r => { delete r.canRejectRay; }]) reject(edit);
});

test('raw/published SHA and normalized source pins are not replaceable by mutated metadata', () => {
  reject(r => { r.pins['normal.bin'] = '0'.repeat(64); }, /pins/);
  reject(r => { r.sourcePins['relief-position-envelope.mjs'] = '0'.repeat(64); }, /source pins/);
  reject(r => { r.sourcePins['composed-height-interval.mjs'] = '0'.repeat(64); }, /source pins/);
  reject(r => { r.sourcePinEncoding = 'platform bytes'; });
  for (const name of Object.keys(buffers)) {
    const bytes = Buffer.from(buffers[name]); bytes[0] ^= 1;
    assert.throws(() => verify(report, { ...buffers, [name]: bytes }), /raw artifact SHA/);
  }
  const tail = Buffer.from(buffers['normal.bin']); tail.writeUInt32LE(0, tail.length - 4);
  assert.throws(() => verify(report, { ...buffers, 'normal.bin': tail }), /raw artifact SHA/);
});

test('report is detached, contains twelve complete leaf cohorts and grants no field/cost acceptance', () => {
  assert.notStrictEqual(report, replay); assert.notStrictEqual(report.boxes[0], replay.boxes[0]);
  assert.equal(new Set(report.segments.map(s => s.queryIndex)).size, 12);
  for (const key of flags) assert.equal(report[key], false);
  assert.match(report.scope, /not coordinate\/field error or terrain rejection/);
  assert.equal(Object.hasOwn(report, 'gpuMs'), false); assert.equal(Object.hasOwn(report, 'queryWallMs'), false);
});
