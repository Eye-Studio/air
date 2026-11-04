import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSecondaryDomain, buildSecondaryDomainFixture } from '../tools/stage-fine-parent-secondary-qa.mjs';
import { spawnSync } from 'node:child_process';

function report() {
  const make = arm => {
    const a = new Float32Array(16), w = new Uint32Array(a.buffer);
    for (let i = 0; i < 2; i++) {
      a.set([i ? -1 : 100, 0, 0, 0], i * 8);
      w.set([i, 837891, arm, arm ? (1 << 16) | 4 : 5], i * 8 + 4);
    }
    return Array.from(w);
  };
  return { ok: true, state: 'complete', errors: [], uncapturedErrors: 0, validationErrors: 0,
    compilationErrors: 0, deviceLosses: 0, words: make(0), comparisonWords: make(1),
    timingUnavailable: false, timing: { samples: 16, batch: 8,
      rawMs: [Array(16).fill(8), Array(16).fill(6)] } };
}
test('paired checker recomputes dispatch medians and retains root/work classifications', () => {
  const r = analyzeSecondaryDomain(report(), 2);
  assert.deepEqual(r.queries, [10, 8]); assert.deepEqual(r.domainPaths, [0, 2]);
  assert.equal(r.rootWordDifferences, 0); assert.equal(r.hits, 1); assert.equal(r.misses, 1);
  assert.deepEqual(r.timing.perDispatchMs, [1, .75]); assert.equal(r.timing.status, 'COMPONENT_COST_PASS');
});
test('slower candidate and unavailable timestamps never become cost passes', () => {
  const r = report(); r.timing.rawMs[1].fill(16);
  assert.equal(analyzeSecondaryDomain(r, 2).timing.status, 'COST_REJECT');
  r.timingUnavailable = true; delete r.timing;
  assert.equal(analyzeSecondaryDomain(r, 2).timing.status, 'UNAVAILABLE');
});
test('an all-fallback population is not accepted as proof of the new method even if timestamps are lower', () => {
  const r = report(); r.comparisonWords[7] = r.comparisonWords[15] = 4;
  const a = analyzeSecondaryDomain(r, 2);
  assert.equal(a.sourcePathExecuted, false); assert.equal(a.timing.status, 'UNEXERCISED');
});
test('readback/marker/counter/error/timing corruption rejects instead of masking a row', () => {
  for (const mutate of [
    r => { r.ok = false; }, r => { r.validationErrors = 1; }, r => { r.words.pop(); },
    r => { r.comparisonWords[5] = 0; }, r => { r.comparisonWords[0] = 0x7fc00000; },
    r => { r.comparisonWords[7] = (5 << 16) | 4; }, r => { r.words[7] = (1 << 16) | 5; },
    r => { r.timing.rawMs[1][4] = 0; }, r => { r.timing.rawMs[0].pop(); },
  ]) { const r = report(); mutate(r); assert.throws(() => analyzeSecondaryDomain(r, 2)); }
});
test('changed roots are explicitly classified, not asserted to be quality-equivalent', () => {
  const r = report(), f = new Float32Array(Uint32Array.from(r.comparisonWords).buffer);
  f[0] = -1; f[8] = 200; r.comparisonWords = Array.from(new Uint32Array(f.buffer));
  const a = analyzeSecondaryDomain(r, 2);
  assert.equal(a.lostHits, 1); assert.equal(a.gainedHits, 1); assert.match(a.quality, /require classification/);
});
test('authenticated actual capture generates current paired sources; explicit Naga is a separate gate', async t => {
  if (!process.env.AIR_SECONDARY_CAPTURE) return t.skip('Historical external capture not installed in a clean checkout');
  const b = await buildSecondaryDomainFixture(process.env.AIR_SECONDARY_CAPTURE);
  assert.equal(b.fixture.count, 5052); assert.equal(b.fixture.changedCanonicalWords.length, 1);
  assert.ok(b.fixture.parentBound < b.fixture.fineBound);
  for (const [name, source] of Object.entries(b.files).filter(([name]) => name.endsWith('.wgsl'))) {
    if (name.includes('timing')) assert.doesNotMatch(source, /secondaryQueries/);
    else assert.match(source, /secondaryQueries\+\+/);
    if (name.startsWith('extended')) assert.match(source, /fn fineParentDomainTraceSample\(/);
    if (process.env.AIR_WGSL_VALIDATE) {
      const r = spawnSync(process.env.AIR_WGSL_VALIDATE, [], { input: source, encoding: 'utf8', timeout: 30000 });
      assert.equal(r.status, 0, name + r.stdout + r.stderr);
    }
  }
});
