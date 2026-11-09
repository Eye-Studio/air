import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readReconstructedHostMotionEvidence, verifyReconstructedHostMotionRun,
  verifyReconstructedHostMotionFailure, authenticateReconstructedHostMotionBlob } from '../tools/pack-reconstructed-host-motion-evidence.mjs';

const root = new URL('../docs/evidence/reconstructed-host-motion-20261109/', import.meta.url);
const { index, run, failure, pins } = readReconstructedHostMotionEvidence(fileURLToPath(root));
const sha = b => createHash('sha256').update(b).digest('hex');
const parse = b => JSON.parse(b);

// Reauthenticate in-memory corruptions to exercise raw semantic checks, not just hashes.
function tamper(edit) {
  const files = new Map(run), report = parse(files.get('report.json'));
  const change = (name, fn) => {
    const bytes = Buffer.from(files.get(name)); fn(bytes); files.set(name, bytes);
    if (report.pins[name]) report.pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  const changeJson = (name, fn) => {
    const value = parse(files.get(name)); fn(value);
    const bytes = Buffer.from(JSON.stringify(value)); files.set(name, bytes);
    report.pins[name] = { bytes: bytes.length, sha256: sha(bytes) };
  };
  edit({ files, report, change, changeJson }); files.set('report.json', Buffer.from(JSON.stringify(report))); return files;
}
const findPixel = (files, name, predicate) => {
  const b = files.get(name);
  for (let i = 0; i < 512 * 320; i++) if (predicate(b, i)) return i;
  assert.fail('Required corruption witness absent');
};

test('original report/pins authenticate; lossless gzip reuses siblings without modifying their indices', () => {
  assert.equal(sha(run.get('report.json')), '1e5f94f3e2ca51e5754dfbf8507d38c30fdb3a918ea189eb01241c26591f0511');
  assert.deepEqual(verifyReconstructedHostMotionRun(run), index.run.verified);
  assert.match(index.scope, /getDispatchPlan is overridden to indirect-only/);
  assert.match(index.scope, /Progressive core remains unprepared/);
  assert.match(index.scope, /not full browser\/game pipeline/);
  assert.match(index.timingPolicy, /FIRST COLD record is not trimmed/);
  assert.match(index.timingPolicy, /No medians, stability or FPS claims/);
  const local = pins.filter(p => p.file.startsWith('blobs/'));
  assert.equal(index.blobs, pins.length); assert.equal(index.localBlobs, local.length);
  assert.equal(index.reusedBlobs, pins.length - local.length); assert.ok(index.reusedBlobs > 0);
  assert.equal(index.localStoredBytes, local.reduce((n, p) => n + p.storedBytes, 0));
  assert.deepEqual(readdirSync(new URL('blobs/', root)).sort(), local.map(p => p.sha256 + '.gz').sort());
  for (const [sibling, pin] of Object.entries(index.support)) {
    const prior = authenticateReconstructedHostMotionBlob(pin, readFileSync(new URL(pin.file, root)));
    assert.deepEqual(prior, readFileSync(new URL(`../${sibling}/index.json`, root)));
  }
  for (const pin of pins.filter(p => p.file.startsWith('../'))) {
    const sibling = pin.file.split('/')[1], old = parse(readFileSync(new URL(`../${sibling}/index.json`, root)));
    const matches = value => value && typeof value === 'object' &&
      (value.file === `blobs/${pin.sha256}.gz` && value.sha256 === pin.sha256 && value.storedSha256 === pin.storedSha256 || Object.values(value).some(matches));
    assert.ok(matches(old), 'Sibling pin must already exist');
  }
});

test('all raw images, three motion packets and all 18 timestamps reproduce untrimmed records', () => {
  const verified = verifyReconstructedHostMotionRun(run);
  assert.deepEqual(verified.records.map(r => r.sampled), [40960, 40960, 40960]);
  assert.deepEqual(verified.records.map(r => r.filled), [84, 147, 83]);
  assert.deepEqual(verified.records.map(r => r.far), [128, 0, 726]);
  assert.deepEqual(verified.records.map(r => [r.primaryMs, r.exactMs, r.reconstructedMs]),
    [[6.619136, 268.959744, 74.645504], [.851968, 40.63232, 18.808832], [.786432, 38.862848, 18.087936]]);
  assert.deepEqual(verified.records.map(r => r.firstCold), [true, false, false]);
  assert.equal(run.get('timestamps.bin').length, 144);
  assert.equal(verified.ownersDrained, true);
  assert.deepEqual(verified.compilation, { compiled: 16, reused: 7, outputStorageTextures: 7,
    reconstructionStorageTextures: 6, canonicalSha256: 'dc71fc0e9b242b760126a11bd188321058a52558f343389544821f40e78eae00' });
});

test('failed admission is separate; pre-error-path-fix executed owner is never repinned', () => {
  assert.deepEqual(verifyReconstructedHostMotionFailure(failure), index.failure.verified);
  assert.equal(failure.has('report.json'), false);
  const forged = new Map(failure); forged.set('report.json', Buffer.from('{"executionPassed":true}'));
  assert.throws(() => verifyReconstructedHostMotionFailure(forged));
  for (const n of ['compile-000.wgsl', 'compile-001.wgsl', 'compile-002.wgsl', 'scene-18.bin']) assert.deepEqual(failure.get(n), run.get(n));
  assert.match(index.sourceDelta, /predates coordinator childrenReady/);
  assert.match(index.sourceDelta, /CPU-only qualification/);
  assert.match(index.sourceDelta, /no repinning, re-execution or new GPU claim/);
  assert.doesNotMatch(run.get('source-rhi__webgpu-reconstructed-indirect.mjs').toString(), /childrenReady/);
  assert.equal(parse(run.get('report.json')).pins['source-rhi__webgpu-reconstructed-indirect.mjs'].sha256,
    'f22e1a6d59af6ed66423c1fc6b2c261261ce366f150ff86b049b369e66577b59');
});

test('storage corruption, unsafe references, altered original pins and missing files reject', () => {
  const pin = pins.find(p => p.bytes > 100), stored = readFileSync(new URL(pin.file, root)), corrupt = Buffer.from(stored);
  corrupt[corrupt.length - 1] ^= 1;
  assert.throws(() => authenticateReconstructedHostMotionBlob(pin, corrupt));
  for (const file of ['../../escape.gz', '/absolute.gz', 'blobs/invalid.gz'])
    assert.throws(() => authenticateReconstructedHostMotionBlob({ ...pin, file }, stored));
  for (const name of ['pro-canonical.wgsl', 'advance-yaw-hit0.bin', 'timestamps.bin']) {
    const files = new Map(run); files.delete(name); assert.throws(() => verifyReconstructedHostMotionRun(files));
  }
  const files = new Map(run), modified = Buffer.from(files.get('baseline-frame.bin'));
  modified[0] ^= 1; files.set('baseline-frame.bin', modified); assert.throws(() => verifyReconstructedHostMotionRun(files));
});

test('reauthenticated poison/sample/alpha/coverage/hole/far bypass corruptions reject', () => {
  const edits = [
    ({ change }) => change('advance-yaw-hit0.bin', b => b.writeFloatLE(NaN, 16 * 1000)),
    ({ change }) => change('baseline-sparse.bin', b => b.writeUInt16LE(0x7e00, (318 * 512 + 510) * 8)),
    ({ change }) => change('lateral-look-candidate.bin', b => b.writeUInt16LE(0x7e00, 100 * 8)),
    ({ change }) => change('advance-yaw-exact.bin', b => b.writeUInt16LE(0x7c00, 200 * 8)),
    ({ change }) => change('baseline-candidate.bin', b => b.writeUInt16LE(0, 6)),
    ({ change }) => change('lateral-look-coverage.bin', b => b.writeUInt32LE(9, 0)),
    ({ files, change }) => {
      const i = findPixel(files, 'lateral-look-coverage.bin', (b, i) => b.readUInt32LE(i * 4) === 0);
      change('lateral-look-candidate.bin', b => b.writeUInt16LE(b.readUInt16LE(i * 8) ^ 1, i * 8));
    },
    ({ files, change }) => {
      const i = findPixel(files, 'advance-yaw-hit0.bin', (b, i) => b.readFloatLE(i * 16 + 12) >= 80);
      change('advance-yaw-coverage.bin', b => b.writeUInt32LE(2, i * 4));
    },
  ];
  for (const edit of edits) assert.throws(() => verifyReconstructedHostMotionRun(tamper(edit)));
});

test('reauthenticated frozen primary/camera, serial, trimmed cold timing and lifetime corruptions reject', () => {
  const edits = [
    ({ files, change }) => change('lateral-look-hit0.bin', b => files.get('baseline-hit0.bin').copy(b)),
    ({ change }) => change('advance-yaw-frame.bin', b => b.writeFloatLE(1, 123 * 4)),
    ({ files, change }) => change('lateral-look-frame.bin', b => files.get('baseline-frame.bin').copy(b, 16, 16, 28)),
    ({ change }) => change('baseline-frame.bin', b => b.writeFloatLE(0, 43 * 4)),
    ({ change }) => change('timestamps.bin', b => b.writeBigUInt64LE(b.readBigUInt64LE(0), 8)),
    ({ report }) => { report.records.shift(); },
    ({ report }) => { report.records[0].exactMs = report.records[1].exactMs; },
    ({ report }) => { report.records[2].query = 6; },
    ({ report }) => { report.after.inner.liveTickets = 1; },
    ({ report }) => { report.before.fallback.ready = false; },
    ({ report }) => { report.errors.push('validation'); },
  ];
  for (const edit of edits) assert.throws(() => verifyReconstructedHostMotionRun(tamper(edit)));
});

test('reauthenticated compiler/descriptor/canonical/scope corruptions reject', () => {
  const edits = [
    ({ changeJson }) => changeJson('compile-004-request.json', r => { r.bindGroups[1].entries[0].storageTexture.format = 'rgba16float'; }),
    ({ changeJson }) => changeJson('compile-006-request.json', r => { r.bindGroups[0].entries[0].buffer.type = 'storage'; }),
    ({ changeJson }) => changeJson('compile-003-diagnostics.json', d => { d.push({ type: 'error' }); }),
    ({ report }) => { report.compiles.at(-1).entryPoint = 'inventedMain'; },
    ({ report }) => { report.stages[0].label = 'not-Pro'; },
    ({ change }) => change('pro-canonical.wgsl', b => { const at = b.indexOf('fn pathIndirect('); b[at] = 120; }),
    ({ report }) => { report.scope = 'Full browser FPS acceptance'; },
  ];
  for (const edit of edits) assert.throws(() => verifyReconstructedHostMotionRun(tamper(edit)));
});
