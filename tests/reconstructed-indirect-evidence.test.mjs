import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readReconstructedIndirectEvidence, verifyReconstructedIndirectRun,
  verifyReconstructedIndirectFailure, verifyReconstructedIndirectPriorFailure,
  authenticateReconstructedIndirectBlob } from '../tools/pack-reconstructed-indirect-evidence.mjs';

const root = new URL('../docs/evidence/reconstructed-indirect-20261109/', import.meta.url);
const { index, runs, failure, priorFailure, pins } = readReconstructedIndirectEvidence(fileURLToPath(root));
const sha = b => createHash('sha256').update(b).digest('hex');
const parse = b => JSON.parse(b);

// Test mutations are deliberately reauthenticated to reach raw semantic gates;
// they never write or repin the archived files.
function tamper(label, edit) {
  const files = new Map(runs[label]), report = parse(files.get('report.json'));
  const change = (name, fn) => {
    const b = Buffer.from(files.get(name)); fn(b); files.set(name, b);
    if (report.pins[name]) report.pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  edit({ files, report, change }); files.set('report.json', Buffer.from(JSON.stringify(report)));
  return files;
}
function changeAllOutput(change, fn) {
  for (let pair = -1; pair < 6; pair++) change(`reconstructed-${pair}.bin`, fn);
}

test('all three reports retain their original pin maps; every blob authenticates with sibling reuse', () => {
  assert.equal(index.decision, 'opt-in-only; quality not accepted');
  assert.equal(index.acceptedExecutedCandidate, 'final');
  assert.equal(sha(runs.prefallback.get('report.json')), 'eec03496b842eb7dab0d9e086d50bb54fff189befcd505a8ce59a84f9d2842a2');
  assert.equal(sha(runs.fallback.get('report.json')), 'b7ec419f1b3b20be45f04597d53d68148cd034cf47d159a407c100992f1b62e8');
  assert.equal(sha(runs.final.get('report.json')), 'f8e6320e7feeeea20c62ee19bc0524e1e1cb18830af95e87789cc4db2d012fdd');
  for (const [label, files] of Object.entries(runs)) {
    assert.deepEqual(verifyReconstructedIndirectRun(label, files, runs.prefallback), index.runs[label].verified);
    for (const [name, hash] of Object.entries(index.runs[label].sourceGenerations)) {
      assert.equal(sha(files.get(name)), hash); assert.equal(parse(files.get('report.json')).pins[name].sha256, hash);
    }
  }
  const local = pins.filter(p => p.file.startsWith('blobs/'));
  assert.equal(index.blobs, pins.length); assert.equal(index.localBlobs, local.length);
  assert.equal(index.reusedBlobs, pins.length - local.length); assert.ok(index.reusedBlobs > 0);
  assert.equal(index.localStoredBytes, local.reduce((n, p) => n + p.storedBytes, 0));
  assert.deepEqual(readdirSync(new URL('blobs/', root)).sort(), local.map(p => p.sha256 + '.gz').sort());
  for (const pin of pins.filter(p => p.file.startsWith('../'))) {
    const sibling = pin.file.split('/')[1], support = index.support['prior-' + sibling + '-index.json'];
    const old = parse(authenticateReconstructedIndirectBlob(support, readFileSync(new URL(support.file, root))));
    assert.ok([...Object.values(old.support ?? {}), ...Object.values(old.runs).flatMap(r => Object.values(r.artifacts))]
      .some(p => p.file === `blobs/${pin.sha256}.gz` && p.sha256 === pin.sha256 && p.storedSha256 === pin.storedSha256));
  }
});

test('independent medians, coverage, exact fills and preserved prior output are reconstructed, not accepted booleans', () => {
  assert.deepEqual(index.runs.prefallback.verified.timing, { exact: 38.469632000000004, reconstructed: 11.370496 });
  assert.deepEqual(index.runs.fallback.verified.timing, { exact: 34.930688, reconstructed: 16.187392 });
  for (const r of Object.values(index.runs)) assert.equal(r.verified.sampled, 40960);
  assert.equal(index.runs.fallback.verified.exactFallback, 84);
  assert.equal(index.runs.fallback.verified.preserved, 163756);
  assert.ok(index.runs.final.verified.distanceBypass > 0);
  assert.ok(index.runs.final.verified.stableDomain > 1000);
  assert.ok(index.runs.final.verified.changedCoverage > 0);
  assert.deepEqual(index.runs.final.verified.controls.map(c => [c.mode, c.holes, c.maxError]),
    [['plane', 0, 0], ['thin-depth', 8, 0], ['poison', 64, 0], ['distance-limit', 0, 0]]);
});

test('failed parse and obsolete prior-coverage check remain separate non-passing appendices', () => {
  assert.deepEqual(verifyReconstructedIndirectFailure(failure, runs.prefallback), index.failure.verified);
  assert.deepEqual(verifyReconstructedIndirectPriorFailure(priorFailure), index.priorFailure.verified);
  assert.equal(failure.has('report.json'), false); assert.equal(priorFailure.has('report.json'), false);
  const forged = new Map(failure); forged.set('report.json', Buffer.from('{"executionPassed":true}'));
  assert.throws(() => verifyReconstructedIndirectFailure(forged, runs.prefallback));
});

test('executed source generations retain both prior omissions and final guards without retroactive repinning', () => {
  const shader = 'source-shaders__webgpu__indirect-reconstruction.mjs';
  assert.deepEqual(runs.prefallback.get(shader), runs.fallback.get(shader));
  const old = runs.fallback.get(shader).toString(), final = runs.final.get(shader).toString();
  assert.equal(final.replace(' || a.w >= 80.0', ''), old);
  const owner = 'source-rhi__webgpu-reconstructed-indirect.mjs';
  assert.doesNotMatch(runs.fallback.get(owner).toString(), /if\(fallback\)planIndirectContinuation/);
  assert.match(runs.final.get(owner).toString(), /if\(fallback\)planIndirectContinuation/);
  const emitted = 'reconstructed-indirect-reconstruction.wgsl';
  assert.equal(runs.final.get(emitted).toString().replace(' || a.w >= 80.0', ''), runs.fallback.get(emitted).toString());
});

test('tampered byte/pin/storage path and missing artifacts fail authentication', () => {
  const pin = pins.find(p => p.bytes > 100), stored = readFileSync(new URL(pin.file, root)), corrupt = Buffer.from(stored);
  corrupt[corrupt.length - 1] ^= 1;
  assert.throws(() => authenticateReconstructedIndirectBlob(pin, corrupt));
  for (const file of ['../../outside.gz', 'blobs/not-a-hash.gz', '/absolute.gz'])
    assert.throws(() => authenticateReconstructedIndirectBlob({ ...pin, file }, stored));
  const missing = new Map(runs.final); missing.delete('coverage.bin');
  assert.throws(() => verifyReconstructedIndirectRun('final', missing, runs.prefallback));
});

test('reauthenticated sample poison, alpha drift, false coverage and unfilled holes are rejected', () => {
  const cases = [
    ({ change }) => change('sparse.bin', b => b.writeUInt16LE(0x7e00, 0)),
    ({ change }) => changeAllOutput(change, b => b.writeUInt16LE(0, 6)),
    ({ change }) => change('coverage.bin', b => b.writeUInt32LE(9, 0)),
    ({ change, files }) => {
      const c = files.get('coverage.bin'); let i = 0; while (c.readUInt32LE(i * 4) !== 0) i++;
      changeAllOutput(change, b => b.writeUInt16LE(b.readUInt16LE(i * 8) ^ 1, i * 8));
    },
    ({ change, files }) => {
      const c = files.get('coverage.bin'); let i = 0; while (c.readUInt32LE(i * 4) !== 2) i++;
      changeAllOutput(change, b => b.writeUInt16LE(b.readUInt16LE(i * 8) ^ 1, i * 8));
    },
  ];
  for (const edit of cases) assert.throws(() => verifyReconstructedIndirectRun('fallback', tamper('fallback', edit), runs.prefallback));
});

test('reauthenticated timestamp/order/stat/control mutations and removed distance bypass fail semantic gates', () => {
  const cases = [
    ({ change }) => change('timestamps.bin', b => b.writeBigUInt64LE(b.readBigUInt64LE(0), 8)),
    ({ report }) => { report.records[1].query = 0; },
    ({ report }) => { report.groups.house.energy += 1; },
    ({ change }) => change('control-plane-output.bin', b => b.writeUInt16LE(0, 0)),
    ({ change }) => change('control-thin-depth-coverage.bin', b => b.writeUInt32LE(2, 3 * 4)),
    ({ change }) => change('control-poison-output.bin', b => b.writeUInt16LE(0x7e00, 0)),
    ({ change }) => change('control-distance-limit-output.bin', b => b.writeUInt16LE(0x3c00, 0)),
    ({ change }) => change('control-distance-limit-coverage.bin', b => b.writeUInt32LE(1, 0)),
  ];
  for (const edit of cases) assert.throws(() => verifyReconstructedIndirectRun('final', tamper('final', edit), runs.prefallback));
});
