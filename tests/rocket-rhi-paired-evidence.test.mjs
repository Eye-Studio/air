import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validatePairedRocketRhi} from '../tools/rocket-rhi-paired-evidence.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const passes = ['pro-trace', 'direct-tiled-light-transport', 'specular-tiled-light-transport',
  'pro-atmosphere', 'rigid-pro-surface', 'pro-output', 'post-pass-0', 'beginRenderPass'];
function fixture() {
  const sequence = [false, true, true, false, false, true], images = {};
  const report = {schema: 1, sequence, errors: [], diagnostics: [], cohorts: sequence.map((localShadowQueries, index) => ({
    index, localShadowQueries,
    ready: {core: {state: 'ready'}, reflection: {base: 'ready', baseError: null}, gpuTiming: {available: true}},
    states: ['lit', 'idle'].map(name => {
      const bytes = Buffer.alloc(1024 * 640 * 4, 20);
      if (name === 'lit') for (let p = 0; p < 101 * 4; p += 4) bytes[p] = 40;
      const imageName = `paired-${index}-${name}`;
      images[imageName] = bytes;
      return {name, image: {name: imageName, sha256: sha(bytes)},
        gpu: Array.from({length: 40}, (_, i) => ({gpuFrameMs: i < 12 ? 999 : 10,
          gpuPassMs: Object.fromEntries(passes.map(p => [p, i < 12 ? 100 : 1])), gpuPassTruncated: false})),
        cpu: Array.from({length: 28}, (_, i) => ({submitMs: i + 1, fencedMs: i + 2})),
        counters: Array.from({length: 28}, () => ({buffers: 0, textures: 0, writeTextureCalls: 0, writeBufferBytes: 64}))};
    }),
  }))};
  return {report, images};
}
const run = ({report, images}) => validatePairedRocketRhi(report, images);
function reject(edit, pattern) {
  const f = fixture(); edit(f);
  assert.throws(() => run(f), pattern ?? /Invalid paired Rocket RHI protocol/);
}
function replaceImage(f, cohort, name, edit) {
  const state = f.report.cohorts[cohort].states.find(s => s.name === name);
  // Clone bytes before masking; never produce nested multi-MiB assertion diffs.
  const bytes = Buffer.from(f.images[state.image.name]); edit(bytes);
  f.images[state.image.name] = bytes; state.image.sha256 = sha(bytes);
}

test('synthetic protocol recomputes warmup-excluded cohort and 84-sample variant summaries without mutation', () => {
  const f = fixture(), before = JSON.stringify(f.report);
  const result = run(f);
  assert.equal(JSON.stringify(f.report), before);
  assert.equal(result.cohorts.length, 6);
  for (const variant of Object.values(result.variants)) for (const state of Object.values(variant)) {
    assert.equal(state.gpu.calls, 84); assert.equal(state.gpu.medianMs, 10); assert.equal(state.gpu.p95Ms, 10);
    assert.equal(state.passes['pro-trace'].totalMs, 84);
    assert.equal(state.cpuSubmit.medianMs, 14); assert.equal(state.cpuSubmit.p95Ms, 27);
    assert.equal(state.fenced.medianMs, 15); assert.deepEqual(state.uploadBytesPerMeasuredFrame, [64]);
  }
  assert.equal(result.cohorts[0].states[0].gpu.calls, 28);
  assert.equal(result.changedPixels, 101); assert.equal(result.gates.performanceWithinFivePercent, true);
});

test('false performance claims cannot hide idle regression or P95-only regression', () => {
  for (const mode of ['idle', 'tail']) {
    const f = fixture(); f.report.gates = {performanceWithinFivePercent: true};
    f.report.summary = {medianMs: 0, p95Ms: 0};
    for (const c of f.report.cohorts.filter(c => c.localShadowQueries)) {
      const state = c.states.find(s => s.name === (mode === 'idle' ? 'idle' : 'lit'));
      for (let i = mode === 'idle' ? 12 : 38; i < 40; i++) state.gpu[i].gpuFrameMs = 11;
    }
    const r = run(f); assert.equal(r.gates.performanceWithinFivePercent, false);
    assert.equal(r.ratios[mode === 'idle' ? 'idle' : 'lit'].p95, 1.1);
    if (mode === 'tail') assert.equal(r.ratios.lit.median, 1);
  }
});

test('strict sequence, cohort identity, state coverage and sample counts', () => {
  for (const edit of [
    f => { f.report.schema = 2; }, f => { f.report.sequence[0] = true; },
    f => { f.report.cohorts.pop(); }, f => { f.report.cohorts[0].index = 1; },
    f => { f.report.cohorts[0].localShadowQueries = true; },
    f => { f.report.cohorts[0].states[1].name = 'lit'; },
    f => { f.report.cohorts[0].states.pop(); },
    ...['gpu', 'cpu', 'counters'].map(k => f => { f.report.cohorts[0].states[0][k].pop(); }),
  ]) reject(edit);
});

test('errors, diagnostics and incomplete readiness cannot be hidden by passed claims', () => {
  for (const key of ['errors', 'diagnostics']) {
    reject(f => { f.report.passed = true; f.report[key].push('failure'); });
    reject(f => { delete f.report[key]; });
  }
  for (const edit of [
    r => { r.core.state = 'pending'; }, r => { r.reflection.base = 'failed'; },
    r => { r.reflection.baseError = 'fallback'; }, r => { r.gpuTiming.available = false; },
  ]) reject(f => edit(f.report.cohorts[0].ready));
});

test('every GPU frame including warmup needs complete finite untruncated timings', () => {
  for (const pass of passes) reject(f => { delete f.report.cohorts[0].states[0].gpu[0].gpuPassMs[pass]; }, new RegExp(pass));
  for (const value of [NaN, Infinity, -1, '1', undefined]) {
    reject(f => { f.report.cohorts[0].states[0].gpu[20].gpuFrameMs = value; });
    reject(f => { f.report.cohorts[0].states[0].gpu[20].gpuPassMs['pro-trace'] = value; });
    reject(f => { f.report.cohorts[0].states[0].cpu[0].submitMs = value; });
    reject(f => { f.report.cohorts[0].states[0].cpu[0].fencedMs = value; });
  }
  reject(f => { f.report.cohorts[0].states[0].gpu[39].gpuPassTruncated = true; });
});

test('measured allocations/texture uploads and invalid buffer byte counters fail', () => {
  for (const key of ['buffers', 'textures', 'writeTextureCalls'])
    reject(f => { f.report.cohorts[5].states[1].counters[27][key] = 1; }, /resource churn/);
  for (const value of [-1, NaN, undefined, 1.5])
    reject(f => { f.report.cohorts[0].states[0].counters[0].writeBufferBytes = value; }, /writeBufferBytes/);
});

test('image hashes, sizes, same-state byte parity and RGB headlamp witness are independently checked', () => {
  reject(f => { f.images['paired-0-lit'][0] ^= 1; }, /sha256/);
  reject(f => { delete f.images['paired-0-lit']; }, /RGBA/);
  reject(f => { f.images['paired-0-lit'] = Buffer.alloc(4); }, /RGBA/);
  reject(f => replaceImage(f, 4, 'idle', b => { b[1000] ^= 1; }), /parity/);
  reject(f => replaceImage(f, 0, 'lit', b => b.fill(0)), /nonblack/);
  for (const count of [0, 100]) reject(f => {
    for (let c = 0; c < 6; c++) replaceImage(f, c, 'lit', b => {
      b.fill(20); for (let p = 0; p < count * 4; p += 4) b[p] = 40;
      b[3] = 255; // Alpha differences cannot fake headlamp RGB changes.
    });
  }, /headlamp witness/);
});

test('5% boundary and zero timing baselines have explicit ratios, not NaN gates', () => {
  for (const value of [10.5, 10.5001, 0]) {
    const f = fixture();
    for (const c of f.report.cohorts) for (const s of c.states) for (const g of s.gpu)
      g.gpuFrameMs = value === 0 ? 0 : c.localShadowQueries ? value : 10;
    const r = run(f);
    assert.equal(r.gates.performanceWithinFivePercent, value !== 10.5001);
    assert.equal(r.ratios.lit.median, value === 0 ? 1 : value / 10);
  }
  const f = fixture();
  for (const c of f.report.cohorts) if (!c.localShadowQueries)
    for (const s of c.states) for (const g of s.gpu) g.gpuFrameMs = 0;
  const r = run(f); assert.equal(r.ratios.idle.median, null); assert.equal(r.gates.performanceWithinFivePercent, false);
});
