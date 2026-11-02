import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { installTerrainModule, verifyTerrainWordTextureReport } from '../tools/terrain-word-texture-fixture.mjs';

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[7] + sorted[8]) / 2;
};
function fixture() {
  const count = 3;
  const words = Array.from({ length: count * 16 }, (_, i) => {
    const column = i % 16, row = Math.floor(i / 16);
    if (column === 12) return row;
    if (column === 15) return 0x73747031;
    return column < 12 ? 0x3f800000 + row * 16 + column : 0;
  });
  const reference = { count, width: 4, height: 2, textureMode: 'mirror',
    costGate: { medianRatio: 0.90, p95Ratio: 1.05, samples: 16, batch: 8, warmup: 4 }, scope: 'synthetic verifier-only evidence' };
  const rawMs = [Array.from({ length: 16 }, (_, i) => 80 + i), Array.from({ length: 16 }, (_, i) => (80 + i) * 0.8)];
  const report = { status: 'PASS', errors: [], completionRecords: count, words, comparisonWords: [...words],
    textureProofs: [{ id: 'reliefWords', width: 4, height: 2, inputBytes: 32, roundtripMismatches: 0 }],
    timing: { samples: 16, batch: 8, warmup: 4, timestampPeriodNs: 1,
      rawMsUnit: 'milliseconds per eight-dispatch batch', rawMs, medianPerDispatchMs: rawMs.map(a => median(a) / 8),
      order: Array.from({ length: 16 }, (_, i) => [i % 2, 1 - i % 2]) } };
  return { report, reference, verify: () => verifyTerrainWordTextureReport(report, reference) };
}
function setTimes(report, original, candidate) {
  report.timing.rawMs = [original, candidate];
  report.timing.medianPerDispatchMs = [original, candidate].map(a => median(a) / 8);
}

test('output shape, integer words, completion/index markers and finite float fields are independently enforced', () => {
  for (const mutate of [r => { r.status = 'FAIL'; }, r => { r.errors.push('validation'); },
    r => { r.completionRecords--; }, r => { r.words.pop(); }, r => { r.comparisonWords.push(0); },
    r => { r.words = null; }, r => { r.comparisonWords[0] = 0.5; }, r => { r.words[0] = -1; },
    r => { r.words[0] = 2 ** 32; }, r => { r.words[0] = NaN; }]) {
    const f = fixture(); mutate(f.report); assert.throws(f.verify, /output shape/);
  }
  for (const kind of ['words', 'comparisonWords']) for (const column of [12, 15]) {
    const f = fixture(); f.report[kind][16 + column] ^= 1;
    assert.throws(f.verify, /completion/);
  }
  for (const bits of [0x7fc01111, 0x7f800000, 0xff800000]) {
    const f = fixture(); f.report.words[0] = bits; f.report.comparisonWords[0] = bits;
    const result = f.verify();
    assert.equal(result.differences, 0); assert.equal(result.invalid, 2);
    assert.equal(result.numeric, 'FAIL'); assert.equal(result.cost, 'PASS'); assert.equal(result.status, 'FAIL');
  }
});

test('full texture roundtrip proof is required with exact identity, dimensions and padded byte extent', () => {
  const valid = fixture(); assert.equal(valid.verify().status, 'PASS');
  for (const mutate of [r => { delete r.textureProofs; }, r => { r.textureProofs = []; },
    r => { r.textureProofs.push({ ...r.textureProofs[0] }); },
    ...Object.entries({ id: 'other', width: 3, height: 3, inputBytes: 24, roundtripMismatches: 1 })
      .map(([key, value]) => r => { r.textureProofs[0][key] = value; })]) {
    const f = fixture(); mutate(f.report); assert.throws(f.verify, /full-byte GPU roundtrip proof/);
  }
});

test('exact numeric equality and median/tail cost are separate gates, neither substitutes for the other', () => {
  const numericFail = fixture(); numericFail.report.comparisonWords[5] ^= 1;
  const changed = numericFail.verify();
  assert.equal(changed.numeric, 'FAIL'); assert.equal(changed.cost, 'PASS'); assert.equal(changed.status, 'FAIL');
  assert.equal(changed.differences, 1); assert.equal(changed.invalid, 0);
  assert.equal(changed.rootDifferences, 0);
  assert.deepEqual(changed.firstDifference, { row: 0, column: 5,
    original: numericFail.report.words[5], candidate: numericFail.report.comparisonWords[5] });
  numericFail.report.comparisonWords[7] ^= 1;
  assert.equal(numericFail.verify().rootDifferences, 1);
  const medianFail = fixture(); setTimes(medianFail.report, Array(16).fill(80), Array(16).fill(73));
  const slower = medianFail.verify(); assert.equal(slower.numeric, 'PASS'); assert.equal(slower.cost, 'FAIL');
  assert.equal(slower.status, 'FAIL');
  const tailFail = fixture(); const candidate = Array(16).fill(64); candidate[15] = 85;
  setTimes(tailFail.report, Array(16).fill(80), candidate);
  const tail = tailFail.verify(); assert.equal(tail.ratio, 0.8); assert.equal(tail.p95Ratio, 85 / 80);
  assert.equal(tail.numeric, 'PASS'); assert.equal(tail.cost, 'FAIL');
  const boundary = fixture(); setTimes(boundary.report, Array(16).fill(80), Array(16).fill(72));
  assert.equal(boundary.verify().status, 'PASS');
});

test('raw alternating batches recompute per-dispatch medians and p95 rather than trusting extra reported summaries', () => {
  const f = fixture();
  const original = [112, 80, 104, 88, 96, 120, 72, 64, 128, 136, 144, 152, 160, 168, 176, 184];
  setTimes(f.report, original, original.map(n => n * 0.75));
  f.report.timing.p95PerDispatchMs = [0, 999999];
  f.report.timing.ratio = 100; f.report.timing.p95Ratio = 100;
  const result = f.verify();
  assert.deepEqual(result.mediansMs, [15.5, 11.625]);
  assert.deepEqual(result.p95Ms, [23, 17.25]);
  assert.equal(result.ratio, 0.75); assert.equal(result.p95Ratio, 0.75);
  assert.equal(result.status, 'PASS');
});

test('counterfeit reported medians, nonpositive/nonfinite samples and malformed alternating order fail closed', () => {
  const counterfeit = fixture(); counterfeit.report.timing.medianPerDispatchMs[1] *= 0.5;
  assert.throws(counterfeit.verify, /reported median mismatch/);
  for (const mutate of [t => { t.samples = 15; }, t => { t.batch = 1; }, t => { t.warmup = 0; },
    t => { t.rawMsUnit = 'milliseconds per dispatch'; }, t => { t.timestampPeriodNs = 0; },
    t => { t.timestampPeriodNs = Infinity; }, t => { t.rawMs[0].pop(); }, t => { t.rawMs.push([]); },
    t => { t.rawMs[0][0] = 0; }, t => { t.rawMs[1][0] = -1; }, t => { t.rawMs[0][0] = NaN; },
    t => { t.rawMs[1][0] = Infinity; }, t => { t.order.pop(); },
    t => { t.order[0] = [1, 0]; }, t => { t.order[1] = [0, 1]; }, t => { t.order[0] = [0, 1, 2]; }]) {
    const f = fixture(); mutate(f.report.timing); assert.throws(f.verify, /paired timing evidence/);
  }
});

test('zero-texture control detection is explicit and mirror comparisons detect signed-zero word differences', () => {
  const negative = fixture(); negative.reference.textureMode = 'zero';
  let result = negative.verify();
  assert.equal(result.negativeControl, true); assert.equal(result.detected, false);
  assert.equal(result.status, 'FAIL', 'a non-discriminating negative control can never be promoted');
  negative.report.comparisonWords[0] = 0;
  result = negative.verify(); assert.equal(result.detected, true); assert.equal(result.numeric, 'FAIL');
  assert.equal(result.status, 'FAIL');
  const mirror = fixture(); mirror.report.words[0] = 0; mirror.report.comparisonWords[0] = 0x80000000;
  result = mirror.verify();
  assert.equal(result.invalid, 0); assert.equal(result.differences, 1); assert.equal(result.numeric, 'FAIL');
  assert.equal(result.negativeControl, false); assert.equal(result.detected, false);
  mirror.report.words[0] = 0x80000000;
  assert.equal(mirror.verify().numeric, 'PASS');
});

test('installTerrainModule installs complete real helper/type declarations and constants under the actual selector VM', () => {
  const context = { window: {} }; vm.createContext(context);
  for (const name of ['global-relief.js', 'wgsl-module-selector.js']) {
    vm.runInContext(readFileSync(new URL('../shaders/webgpu/' + name, import.meta.url), 'utf8'), context);
  }
  const selector = context.window.EngineWgslModuleSelector;
  const helpers = context.window.EngineShaderChunks.webgpuRay.createPointHeightFieldWGSL('globalRelief');
  const declaration = '@group(0) @binding(18) var<storage, read> globalRelief: array<f32>;';
  const current = declaration + '\nconst GLOBAL_RELIEF_HDR: i32 = 16;\n' + helpers;
  const historical = declaration + `
const GLOBAL_RELIEF_HDR: i32 = 999;
struct PointHeightFrame { obsolete: f32, }
fn pointHeightCoordinate(frame: PointHeightFrame, position: vec3f) -> vec2f { return vec2f(-1.0); }
fn diagnostic(frame: PointHeightFrame, p: vec3f) -> vec2f {
  return pointHeightSample(0u, frame, pointHeightCoordinate(frame, p)) + vec2f(f32(GLOBAL_RELIEF_HDR));
}
`;
  const installed = installTerrainModule(historical, current, selector.functionRange);
  const closed = selector.selectStageModuleSource(installed, 'diagnostic');
  assert.equal(closed, installed);
  assert.equal(selector.functionRange(closed, 'diagnostic').text, selector.functionRange(historical, 'diagnostic').text);
  for (const name of ['pointHeightCoordinate', 'pointHeightSample']) {
    assert.equal(selector.functionRange(closed, name).text, selector.functionRange(helpers, name).text);
  }
  assert.equal((closed.match(/struct PointHeightFrame\b/g) || []).length, 1);
  assert.equal((closed.match(/const GLOBAL_RELIEF_HDR\b/g) || []).length, 1);
  assert.equal((closed.match(/@binding\(18\)/g) || []).length, 1);
  assert.doesNotMatch(closed, /obsolete|999/);
  assert.ok(closed.includes('const GLOBAL_RELIEF_HDR: i32 = 16;'));
  assert.throws(() => installTerrainModule(historical.replace(declaration, ''), current, selector.functionRange), /binding drift/);
  assert.throws(() => installTerrainModule(historical + declaration, current, selector.functionRange), /binding drift/);
});
