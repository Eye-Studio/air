import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { analyzeReliefDomainSkipReadback } from '../tools/relief-domain-skip-readback.mjs';
import { buildReliefDomainSkipCandidate } from '../tools/relief-domain-skip-candidate.mjs';
const base = new URL('../docs/evidence/', import.meta.url);
const unzip = url => gunzipSync(readFileSync(url), { maxOutputLength: 4 * 1024 * 1024 });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const modelBytes = unzip(new URL('relief-radial-envelope-20261107/report.json.gz', base));
assert.equal(sha(modelBytes), '789fb8fbfbba75b435cb3aeaa294751cfaa920c7240c22b626b1029ca40b3e30');
const modelRows = JSON.parse(modelBytes).segments.rays, queryIndices = modelRows.map(r => r.queryIndex);
const { window } = await loadRayTransport('specular'), selector = window.EngineWgslModuleSelector;
function fixture(kind) {
  const root = new URL('relief-domain-' + kind + '-gpu-20261107/', base);
  const load = name => unzip(new URL(name + '.gz', root));
  const bytes = load('report.json'), report = JSON.parse(bytes), recoverHits = kind === 'recovery';
  const run = name => Object.fromEntries(['roots', 'skipstats', ...(recoverHits ? ['recovery'] : [])].map(k => [k, load(name + '-' + k + '.bin')]));
  return { root, load, bytes, report, input: { queryIndices, recoverHits, reference: load('reference-roots.bin'), canonicalStats: load('normal-stats.bin'),
    actual: run('candidate'), fallback: run('fallback'), zero: run('candidate-zero'), omitted: run('candidate-omitted') } };
}
for (const [kind, pin] of [['skip', '9bfd86afc9cb16547805de74bd3e91a5fb22d83c4bf44d927ca5bdf4db433cd6'],
  ['recovery', 'b5c1d222219bc907d911e1918ee5dc384b3f1e6ce8bc6b008f1521d6231fadce']]) {
  test('actual ' + kind + ' roots, counters, fallback and poison controls replay', () => {
    const f = fixture(kind); assert.equal(sha(f.bytes), pin); assert.equal(f.report.ok, true);
    assert.deepEqual(f.report.errors, []); assert.deepEqual(f.report.cleanupErrors, []);
    for (const a of f.report.artifacts) { const b = f.load(a.name); assert.equal(b.length, a.bytes); assert.equal(sha(b), a.sha256); }
    const stages = JSON.parse(f.load('stages.json')), frameBytes = unzip(new URL('relief-radial-domain-gpu-20261107/frame.bin.gz', base));
    const pointFrame = Float32Array.from({ length: 32 }, (_, i) => frameBytes.readFloatLE(i * 4));
    const grid = { width: 32, height: 16, stride: 8, coordinate: { x: [33, 479], y: [33, 479] } };
    assert.deepEqual(buildReliefDomainSkipCandidate(stages.reference, selector, { pointFrame, grid, recoverHits: kind === 'recovery' }), stages.candidate);
    assert.deepEqual(f.load('queries.bin'), unzip(new URL('relief-step-overlap-20261107/queries.bin.gz', base)));
    assert.equal(sha(f.load('grid.bin')), '7400b0298f0de6936499bbd49066a84a246ed21d2a8fcfa814752fc632260cc5');
    assert.deepEqual(f.load('normal-roots.bin'), f.input.reference);
    modelRows.forEach((r, i) => assert.equal(f.input.reference.readFloatLE(i * 4), r.expectedRoot));
    const result = analyzeReliefDomainSkipReadback(f.input); assert.deepEqual(result, f.report.skipAnalysis);
    assert.equal(result.attempts, 1054); assert.equal(result.skips, 196); assert.equal(result.loops, 1729); assert.equal(result.canonicalLoops, 4192);
    assert.equal(result.rootMismatches, kind === 'recovery' ? 0 : 4);
    assert.equal(result.exactRoots, kind === 'recovery'); assert.equal(result.performanceAccepted, false);
    if (kind === 'recovery') { assert.equal(result.recoveryCalls, 4); assert.equal(result.recoveryLoops, 451); }
    const guard = JSON.parse(readFileSync(new URL('guard.json', f.root)));
    assert.equal(guard.profilerExit, 0); assert.equal(guard.failure, null); assert.equal(guard.clockPolicy, 'unaltered');
    assert.deepEqual(guard.cleanupErrors, []); assert.equal(guard.performanceAccepted, false);
  });
}
test('extent, padding, accounting, fallback-root, zero and omitted mutations reject', () => {
  const f = fixture('recovery');
  const clone = () => ({ ...f.input, ...Object.fromEntries(['actual', 'fallback', 'zero', 'omitted'].map(name =>
    [name, Object.fromEntries(Object.entries(f.input[name]).map(([k, b]) => [k, Buffer.from(b)]))])) });
  for (const [name, offset, value] of [['roots', 48, 0], ['skipstats', 0, 0xffffffff], ['recovery', 8, 1], ['recovery', 192, 0]]) {
    const bad = clone(); bad.actual[name].writeUInt32LE(value, offset); assert.throws(() => analyzeReliefDomainSkipReadback(bad));
  }
  const fallback = clone(); fallback.fallback.roots.writeFloatLE(1, 0); assert.throws(() => analyzeReliefDomainSkipReadback(fallback));
  for (const offset of [0, 8]) {
    const bad = clone(); bad.fallback.skipstats.writeUInt32LE(0xffffffff, offset); assert.throws(() => analyzeReliefDomainSkipReadback(bad));
  }
  for (const name of ['roots', 'skipstats', 'recovery']) {
    const badZero = clone(); badZero.zero[name].writeUInt32LE(1, 0); assert.throws(() => analyzeReliefDomainSkipReadback(badZero));
    const badOmission = clone(); badOmission.omitted[name].writeUInt32LE(0, 0); assert.throws(() => analyzeReliefDomainSkipReadback(badOmission));
  }
  const short = clone(); short.actual.recovery = short.actual.recovery.subarray(0, -4); assert.throws(() => analyzeReliefDomainSkipReadback(short));
  assert.throws(() => analyzeReliefDomainSkipReadback({ ...f.input, queryIndices: new Array(12).fill(1) }));
  const sparse = queryIndices.slice(); delete sparse[0];
  assert.throws(() => analyzeReliefDomainSkipReadback({ ...f.input, queryIndices: sparse }));
});
