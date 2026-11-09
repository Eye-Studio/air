import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const root = new URL('../docs/evidence/resident-prefix-cost-20261109/', import.meta.url);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = bytes => JSON.parse(bytes);
const finite = (x, positive = false) => assert.ok(typeof x === 'number' && Number.isFinite(x)
  && (positive ? x > 0 : x >= 0), `Invalid numeric metadata: ${x}`);
const stages = ['classify', 'traceLane', 'hitGather', 'hitRoot', 'hitResolve', 'viewGather', 'volumeGather', 'resolve'];
const roles = ['reference', 'resident'];

function readArchive() {
  const index = json(readFileSync(new URL('index.json', root))), files = new Map(), unique = new Map();
  assert.equal(index.version, 1); assert.equal(index.decision, 'rejected-default-promotion');
  for (const [name, pin] of Object.entries(index.artifacts)) {
    assert.match(name, /^[a-zA-Z0-9_.-]+$/); assert.match(pin.sha256, /^[a-f0-9]{64}$/);
    assert.ok(pin.file === `blobs/${pin.sha256}.gz`
      || pin.file === `../indirect-primary-frame-20261109/blobs/${pin.sha256}.gz`);
    assert.ok(Number.isSafeInteger(pin.bytes) && pin.bytes >= 0 && pin.bytes <= 32 * 1024 * 1024);
    assert.ok(Number.isSafeInteger(pin.storedBytes) && pin.storedBytes > 0);
    assert.match(pin.storedSha256, /^[a-f0-9]{64}$/);
    const compressed = readFileSync(new URL(pin.file, root));
    assert.equal(compressed.length, pin.storedBytes); assert.equal(sha(compressed), pin.storedSha256);
    const bytes = gunzipSync(compressed, { maxOutputLength: 32 * 1024 * 1024 });
    assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
    if (unique.has(pin.sha256)) assert.deepEqual(pin, unique.get(pin.sha256));
    unique.set(pin.sha256, pin); files.set(name, bytes);
  }
  const all = [...unique.values()], local = all.filter(p => p.file.startsWith('blobs/'));
  assert.equal(index.blobs, all.length); assert.equal(index.localBlobs, local.length);
  assert.equal(index.reusedBlobs, all.length - local.length);
  assert.equal(index.localStoredBytes, local.reduce((n, p) => n + p.storedBytes, 0));
  assert.equal(index.referencedStoredBytes, all.reduce((n, p) => n + p.storedBytes, 0));
  assert.deepEqual(readdirSync(new URL('blobs/', root)).sort(), local.map(p => `${p.sha256}.gz`).sort());
  const prior = json(files.get('prior-primary-index.json'));
  for (const pin of all.filter(p => p.file.startsWith('../'))) {
    assert.ok(Object.values(prior.runs).some(run => Object.values(run.artifacts).some(p =>
      p.sha256 === pin.sha256 && p.storedSha256 === pin.storedSha256 && p.bytes === pin.bytes)));
  }
  return { index, files };
}

// Independent half decoder/comparison. Do not import the production 1-ULP
// utility: this receipt claims an observed ZERO-ULP result for every frame.
function half(word) {
  const exp = word >>> 10 & 31, mantissa = word & 1023;
  assert.notEqual(exp, 31, 'NaN/Infinity/poison in raw output');
  return (word & 32768 ? -1 : 1) * (exp ? (1 + mantissa / 1024) * 2 ** (exp - 15) : mantissa * 2 ** -24);
}
function compare(reference, candidate) {
  assert.equal(candidate.length, reference.length);
  let maxUlp = 0, maxAbsolute = 0, difference = 0, energy = 0, changed = 0, positive = 0;
  for (let at = 0; at < reference.length; at += 2) {
    const a = reference.readUInt16LE(at), b = candidate.readUInt16LE(at), x = half(a), y = half(b);
    finite(x); finite(y);
    if (at % 8 === 6) { assert.equal(x, 7.25); assert.equal(a, b); continue; }
    const delta = Math.abs(x - y);
    maxUlp = Math.max(maxUlp, Math.abs(a - b)); maxAbsolute = Math.max(maxAbsolute, delta);
    difference += delta; energy += x; if (a !== b) ++changed; if (x > 1e-5) ++positive;
  }
  finite(energy, true); finite(difference); assert.ok(positive > 50);
  assert.deepEqual(candidate, reference, 'Every archived measured output must be bit-exact');
  return { maxUlp, maxAbsolute, difference, energy, relativeL1: difference / energy,
    changed, positive, passed: maxUlp === 0 };
}

function verifyMeasurement(files, report = json(files.get('report.json'))) {
  assert.equal(report.width, 512); assert.equal(report.height, 320); assert.equal(report.samples, 6);
  assert.equal(report.records.length, 12); assert.deepEqual(report.errors, []);
  for (const key of ['referenceMs', 'residentMs', 'speedup']) finite(report[key], true);
  for (const record of report.records) { finite(record.cpuEncodeMs); finite(record.gpuMs, true); }
  assert.equal(report.compiles.length, 16);
  for (const compile of report.compiles) finite(compile.ms, true);
  const fixture = json(files.get('fixture.json'));
  assert.equal(fixture.version, 1); assert.equal(fixture.width, 512); assert.equal(fixture.height, 320);
  finite(fixture.radius, true); assert.equal(fixture.radius, 6371000);
  finite(fixture.cameraHeight); finite(fixture.fov, true); assert.ok(fixture.fov < 180);
  const vector = v => {
    assert.ok(Array.isArray(v) && v.length === 3);
    for (const x of v) assert.ok(typeof x === 'number' && Number.isFinite(x));
  };
  for (const key of ['origin', 'camera', 'target', 'cameraWorld', 'targetWorld']) vector(fixture[key]);
  for (const key of ['forward', 'right', 'up']) vector(fixture.basis[key]);
  assert.deepEqual(fixture.counts, { spheres: 31, boxes: 13 });
  assert.equal(fixture.params.worldGeometry, true); assert.equal(fixture.params.globalRelief, true);
  const frame = files.get('frame.bin'); assert.equal(frame.length, 512);
  for (let at = 0; at < frame.length; at += 4) assert.ok(Number.isFinite(frame.readFloatLE(at)));
  assert.equal(frame.readFloatLE(0), report.width); assert.equal(frame.readFloatLE(4), report.height);
  const expected = files.get('retained-reference.bin'); assert.equal(expected.length, 512 * 320 * 8);
  const timestamps = files.get('timestamps.bin'); assert.equal(timestamps.length, 24 * 8);
  const values = { reference: [], resident: [] };
  for (let ordinal = 0; ordinal < 12; ++ordinal) {
    const record = report.records[ordinal], pair = Math.floor(ordinal / 2);
    const role = (pair % 2 === 0 ? roles : [...roles].reverse())[ordinal % 2];
    assert.equal(record.pair, pair); assert.equal(record.role, role); assert.equal(record.query, ordinal * 2);
    finite(record.cpuEncodeMs); finite(record.gpuMs, true);
    const at = ordinal * 16, begin = timestamps.readBigUInt64LE(at), end = timestamps.readBigUInt64LE(at + 8);
    assert.ok(end > begin); if (ordinal) assert.ok(begin >= timestamps.readBigUInt64LE(at - 8));
    const ms = Number(end - begin) / 1e6; finite(ms, true); assert.equal(record.gpuMs, ms);
    values[role].push(ms);
    const comparison = compare(expected, files.get(`${role}-${pair}.bin`));
    assert.deepEqual(record.comparison, comparison);
  }
  const median = data => { const v = [...data].sort((a, b) => a - b); return (v[2] + v[3]) / 2; };
  const referenceMs = median(values.reference), residentMs = median(values.resident);
  finite(report.referenceMs, true); finite(report.residentMs, true); finite(report.speedup, true);
  assert.equal(report.referenceMs, referenceMs); assert.equal(report.residentMs, residentMs);
  assert.equal(report.speedup, referenceMs / residentMs);
  for (const role of roles) {
    const status = report.statuses[role];
    assert.equal(status.closed, true); assert.equal(status.ready, false); assert.equal(status.lost, false);
    assert.equal(status.failure, null); assert.deepEqual(status.errors, []);
    for (const key of ['slots', 'busySlots', 'pendingEncoders', 'liveTickets']) assert.equal(status[key], 0);
    assert.equal(status.nextTag, 280); // (one warm + six timed) * forty tiles.
  }
  assert.equal(report.compiles.length, 16);
  for (const [i, compile] of report.compiles.entries()) {
    const label = `${roles[Math.floor(i / 8)]}-indirect-continuation-${stages[i % 8]}`;
    assert.equal(compile.label, label); assert.equal(compile.reused, false); finite(compile.ms, true);
    const source = files.get(`${label}.wgsl`).toString(), request = json(files.get(`${label}-request.json`));
    assert.ok(typeof request.entryPoint === 'string' && request.entryPoint.length > 0);
    assert.ok(source.includes(`fn ${request.entryPoint}(`)); assert.ok(Array.isArray(request.bindGroups));
  }
  assert.deepEqual(json(files.get('completed.json')), report.compiles);
  assert.deepEqual(json(files.get('progress.json')), { phase: 'timed', pair: 5, role: 'reference' });
  assert.equal(report.passed, true); // Only AFTER reconstruction, not the oracle.
  return { referenceMs, residentMs };
}

const { index, files } = readArchive();
test('all raw report pins, logs and reused blobs authenticate losslessly', () => {
  const report = json(files.get('report.json'));
  for (const [name, pin] of Object.entries(report.pins)) {
    assert.equal(files.get(name).length, pin.bytes); assert.equal(sha(files.get(name)), pin.sha256);
  }
  assert.equal(files.get('stdout.log').length, 0); assert.equal(files.get('stderr.log').length, 0);
  assert.deepEqual(Object.keys(index.artifacts).sort(), [...Object.keys(report.pins), 'report.json',
    'completed.json', 'progress.json', 'stdout.log', 'stderr.log',
    'post-run-tools__resident-prefix-cost-gpu.mjs', 'prior-primary-index.json'].sort());
  finite(index.execution.wallSeconds, true); assert.equal(index.execution.exitCode, 0);
  assert.equal(index.execution.child, 34196); assert.equal(index.execution.session, 20221);
});

test('all twelve raw outputs, alternating timestamps and medians reconstruct independently', () => {
  assert.deepEqual(verifyMeasurement(files), { referenceMs: 34.89792, residentMs: 33.718272 });
  const report = json(files.get('report.json'));
  const ms = label => report.compiles.find(c => c.label === label).ms;
  assert.equal(ms('reference-indirect-continuation-traceLane'), 13389.4416);
  assert.equal(ms('resident-indirect-continuation-traceLane'), 20542.8366);
  assert.equal(ms('reference-indirect-continuation-hitRoot'), 5915.2016);
  assert.equal(ms('resident-indirect-continuation-hitRoot'), 11618.114099999999);
});

test('executed pre-assert source is immutable and exact one-line reversal matches post-run/current', () => {
  const reversal = index.sourceReversal, old = files.get(reversal.executed), post = files.get(reversal.postRun);
  assert.equal(reversal.addition, '  assert.deepEqual(errors,[]);\n');
  const anchor = "  await save('report.json',{...result,compiles,errors,pins});return result;";
  assert.equal(reversal.anchor, anchor); assert.equal(old.toString().split(anchor).length, 2);
  assert.deepEqual(Buffer.from(old.toString().replace(anchor, reversal.addition + anchor)), post);
  assert.deepEqual(post, readFileSync(new URL('../tools/resident-prefix-cost-gpu.mjs', import.meta.url)));
  assert.deepEqual(files.get('source-shaders__webgpu__resident-prefix-certificate.mjs'),
    readFileSync(new URL('../shaders/webgpu/resident-prefix-certificate.mjs', import.meta.url)));
});

test('bad/nonfinite numeric metadata cannot pass via report booleans', () => {
  for (const bad of [NaN, Infinity, -Infinity, null, '34.8', -1]) {
    for (const key of ['referenceMs', 'residentMs', 'speedup']) {
      const report = json(files.get('report.json')); report[key] = bad;
      assert.throws(() => verifyMeasurement(files, report));
    }
    for (const key of ['gpuMs', 'cpuEncodeMs']) {
      const report = json(files.get('report.json')); report.records[0][key] = bad;
      assert.throws(() => verifyMeasurement(files, report));
    }
    const report = json(files.get('report.json')); report.compiles[0].ms = bad;
    assert.throws(() => verifyMeasurement(files, report));
  }
  for (const mutate of [r => r.records.reverse(), r => r.records[0].query = 2,
    r => r.records[0].comparison.maxUlp = 1, r => r.statuses.resident.liveTickets = 1,
    r => r.samples = 0, r => r.width = Infinity, r => r.records.pop()]) {
    const report = json(files.get('report.json')); mutate(report);
    assert.throws(() => verifyMeasurement(files, report));
  }
  for (const mutate of [f => f.camera[0] = null, f => f.radius = null,
    f => f.basis.up = [0, null, 1], f => f.counts.boxes = null, f => f.width = null]) {
    const altered = new Map(files), fixture = json(files.get('fixture.json')); mutate(fixture);
    altered.set('fixture.json', Buffer.from(JSON.stringify(fixture)));
    assert.throws(() => verifyMeasurement(altered));
  }
});

test('raw poison, black output, single-ULP changes and zero timestamps independently fail', () => {
  for (const word of [0x7e00, 0x7c00, 0xfc00]) {
    const altered = new Map(files), bytes = Buffer.from(files.get('resident-0.bin'));
    bytes.writeUInt16LE(word, 0); altered.set('resident-0.bin', bytes);
    assert.throws(() => verifyMeasurement(altered));
  }
  const changed = new Map(files), bytes = Buffer.from(files.get('resident-0.bin'));
  bytes.writeUInt16LE(bytes.readUInt16LE(0) + 1, 0); changed.set('resident-0.bin', bytes);
  assert.throws(() => verifyMeasurement(changed));
  const black = Buffer.alloc(512 * 320 * 8);
  for (let at = 6; at < black.length; at += 8) black.writeUInt16LE(0x4740, at); // alpha 7.25
  assert.throws(() => compare(black, black));
  const zeroTimes = new Map(files); zeroTimes.set('timestamps.bin', Buffer.alloc(192));
  assert.throws(() => verifyMeasurement(zeroTimes));
});
