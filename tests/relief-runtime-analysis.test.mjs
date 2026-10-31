import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import jpeg from 'jpeg-js';
import { analyzeReliefRuntime as analyze, analyzeReliefRuntimeDirectory } from '../tools/analyze-relief-runtime.mjs';

const revision = 'a'.repeat(40), capability = 'point-pair-v3-v4';
const ids = ['pro-trace', 'direct-tiled-light-transport', 'glass-tiled-light-transport', 'pro-atmosphere',
  'specular-stage-specularExpand', 'specular-stage-specularSolarLighting'];
const pixels = new Uint8Array(1577 * 1119 * 4);
const clockText = Array.from({ length: 30 }, (_, i) => `2026/10/31 11:38:${String(i).padStart(2, '0')}.000, P0, 1905 MHz, 7001 MHz, 50.46 W, 80 %`).join('\n');
function fixture() {
  return { sourceRevision: revision, candidateCapability: capability,
    runs: ['candidate1', 'full', 'candidate2'].map((mode, i) => {
      const current = i === 1 ? 'full' : capability, median = [40, 50, 42][i];
      return { mode, report: { frames: 240, snapshot: { gpuFrame: { count: 120, median, p95: median + 2 },
        gpuCapability: { available: true }, gpuPassTruncated: false, fgSkipCount: 0, throttledCount: 0,
        backgroundSkipCount: 0, uploadBusyCount: 0, gpuPasses: Object.fromEntries(ids.map(id => [id,
          { count: 120, median: median / 10, p95: median / 10 + 1 }])) } },
        state: { sourceRevision: revision, viewport: { width: 1577, height: 1119 }, logs: [{ level: 'warn', message: 'FBX warning' }],
          host: { realFrames: 250, generatedFrames: 0, current: { current, error: null }, errors: [],
            reflections: { base: 'ready', atmosphereReady: true }, events: [
              { event: 'created', owner: 1 }, { event: 'packet-prepare', owner: 1, version: 3, fine: 2332816, point: 2695220 },
              { event: 'packet-commit', owner: 1, source: { current } }] } },
        image: { width: 1577, height: 1119, data: pixels }, clocks: clockText };
    }) };
}
function v4Fixture(initialV3 = true) {
  const input = fixture(); input.expectedPacketVersion = 4;
  for (const run of input.runs) {
    run.state.dom = 'Terrain DEM: active · camera-relief=resident · camera-point=active';
    const host = run.state.host;
    if (initialV3) host.events.push({ event: 'packet-prepare', owner: 1, version: 4, fine: 2332816, point: 2695220 },
      { event: 'packet-commit', owner: 1, source: { current: host.current.current } });
    else host.events[1].version = 4;
  }
  return input;
}
test('matched three-mode gate reports GPU/pass reductions and exact display ROI without claiming FPS', () => {
  const input = fixture(), before = JSON.stringify(input.runs.map(r => [r.report, r.state, r.clocks]));
  const result = analyze(input);
  assert.equal(result.status, 'PASS'); assert.deepEqual(result.gpuMedianMs, [40, 50, 42]);
  assert.ok(Math.abs(result.reductionPercent[0] - 20) < 1e-12);
  assert.ok(Math.abs(result.reductionPercent[1] - 16) < 1e-12);
  assert.deepEqual(result.expandMs, [4, 5, 4.2]); assert.deepEqual(result.solarMs, [4, 5, 4.2]);
  assert.ok(result.p95ReductionPercent.every(Number.isFinite));
  assert.equal(result.fullVsCandidate1.components, 1974357); assert.equal(result.fullVsCandidate1.nonzero, 0);
  assert.deepEqual(result.roi, { x: 0, y: 310, width: 847, height: 777 });
  assert.equal(result.clocks[0].samples, 30); assert.match(result.scope, /NOT foreground FPS/);
  assert.equal(JSON.stringify(input.runs.map(r => [r.report, r.state, r.clocks])), before);
});

test('both candidate runs must meet predeclared median and p95 non-regression limits', () => {
  for (const i of [0, 2]) {
    const median = fixture(); median.runs[i].report.snapshot.gpuFrame = { count: 120, median: 51.001, p95: 54.5 };
    assert.equal(analyze(median).status, 'FAILcost');
    const tail = fixture(); tail.runs[i].report.snapshot.gpuFrame.p95 = 54.601;
    assert.equal(analyze(tail).status, 'FAILcost');
    const edge = fixture(); edge.runs[i].report.snapshot.gpuFrame = { count: 120, median: 51, p95: 52 * 1.05 };
    assert.equal(analyze(edge).status, 'PASS');
  }
});
test('rejects missing/truncated GPU samples, skips, invalid metrics and absent required passes', () => {
  for (const mutate of [r => r.report.frames = 239, r => r.report.snapshot.gpuFrame.count = 119,
    r => r.report.snapshot.gpuFrame.median = NaN, r => r.report.snapshot.gpuFrame.p95 = 1,
    r => r.report.snapshot.gpuPassTruncated = true, r => delete r.report.snapshot.gpuPassTruncated,
    r => r.report.snapshot.fgSkipCount = 1, r => r.report.snapshot.throttledCount = 1,
    r => r.report.snapshot.backgroundSkipCount = 1, r => r.report.snapshot.uploadBusyCount = 1,
    r => delete r.report.snapshot.uploadBusyCount, r => r.report.snapshot.gpuCapability.available = false,
    ...ids.map(id => r => delete r.report.snapshot.gpuPasses[id]),
    r => r.report.snapshot.gpuPasses[ids[4]].count = 119]) {
    const input = fixture(); mutate(input.runs[1]); assert.throws(() => analyze(input));
  }
});
test('exact revision/capability, readiness, errors, generated frames and presentation mismatches fail', () => {
  for (const mutate of [r => r.state.sourceRevision = 'b'.repeat(40), r => r.state.host.current.current = 'full',
    r => r.state.host.errors.push('validation'), r => r.state.logs.push({ level: 'error' }), r => delete r.state.logs,
    r => r.state.host.generatedFrames = 1, r => r.state.host.realFrames = 239,
    r => r.state.host.reflections.base = 'compiling', r => r.state.host.reflections.atmosphereReady = false,
    r => r.state.host.current.error = 0, r => r.state.host.reflections.baseError = 'failed',
    r => r.image.width = 1576, r => r.image.data = new Uint8Array(0), r => r.state.viewport.height = 1120]) {
    const input = fixture(); mutate(input.runs[0]); assert.throws(() => analyze(input));
  }
  assert.throws(() => analyze({ ...fixture(), sourceRevision: 'short' }));
  assert.throws(() => analyze({ ...fixture(), candidateCapability: 'full' }));
  const wrong = fixture(); wrong.runs.reverse(); assert.throws(() => analyze(wrong), /mode order/);
});
test('requires matched committed v3 fine/point publication, rejects stale owners/rollback/pending and mismatched offsets', () => {
  for (const mutate of [h => h.events = [], h => h.events[1].version = 4,
    h => h.events[1].fine = 0, h => h.events[1].point = 1, h => h.events[2].owner = 2,
    h => h.events[2].source.current = 'overview-v1', h => h.events.pop(),
    h => h.events.push({ event: 'packet-rollback' }), h => h.events.push({ event: 'created', owner: 2 }),
    h => h.events[1].fine++, h => h.events[1].point++]) {
    const input = fixture(); mutate(input.runs[1].state.host); assert.throws(() => analyze(input));
  }
});
test('v4 accepts initial v3 then final v4, or direct v4, with matched source and active camera evidence', () => {
  for (const initialV3 of [false, true]) {
    const input = v4Fixture(initialV3), result = analyze(input);
    assert.equal(result.status, 'PASS'); assert.equal(result.expectedPacketVersion, 4);
    assert.deepEqual(result.packet, { version: 4, fine: 2332816, point: 2695220 });
  }
  assert.equal(analyze(fixture()).expectedPacketVersion, 3);
  const wrongDefault = v4Fixture(); delete wrongDefault.expectedPacketVersion;
  assert.throws(() => analyze(wrongDefault), /version downgrade/);
  for (const version of [null, 0, 2, 5, '3', '4', NaN]) {
    assert.throws(() => analyze({ ...fixture(), expectedPacketVersion: version }), TypeError);
  }
});
test('v4 rejects only-v3, pending v4, any committed downgrade, inactive camera and unequal final offsets', () => {
  for (const mutate of [r => r.state.host.events.splice(3), r => r.state.host.events.pop(),
    r => r.state.host.events.push({ event: 'packet-prepare', owner: 1, version: 3, fine: 2332816, point: 2695220 },
      { event: 'packet-commit', owner: 1, source: { current: r.state.host.current.current } }),
    r => r.state.host.events.push({ event: 'packet-prepare', owner: 1, version: 3, fine: 2332816, point: 2695220 },
      { event: 'packet-commit', owner: 1, source: { current: r.state.host.current.current } },
      { event: 'packet-prepare', owner: 1, version: 4, fine: 2332816, point: 2695220 },
      { event: 'packet-commit', owner: 1, source: { current: r.state.host.current.current } }),
    r => r.state.dom = 'camera-point=none', r => r.state.dom = 'camera-point=inactive', r => delete r.state.dom,
    r => r.state.host.events[3].point++, r => r.state.host.events[3].fine++,
    r => r.state.host.events[4].owner = 2, r => r.state.host.events[4].source.current = 'single-point-v3']) {
    const input = v4Fixture(); mutate(input.runs[1]); assert.throws(() => analyze(input));
  }
});
test('v4 retains identical cost/image gates and requires every original GPU/clock sample', () => {
  const median = v4Fixture(); median.runs[2].report.snapshot.gpuFrame = { count: 120, median: 51.001, p95: 54.5 };
  assert.equal(analyze(median).status, 'FAILcost');
  const tail = v4Fixture(); tail.runs[0].report.snapshot.gpuFrame.p95 = 54.601;
  assert.equal(analyze(tail).status, 'FAILcost');
  const image = v4Fixture(), changed = pixels.slice(); changed[(310 * 1577) * 4] = 1;
  image.runs[1].image.data = changed; assert.equal(analyze(image).status, 'FAILimage');
  const samples = v4Fixture(); samples.runs[1].report.snapshot.gpuFrame.count = 119;
  assert.throws(() => analyze(samples));
  const clock = v4Fixture(); clock.runs[0].clocks = ''; assert.throws(() => analyze(clock));
});
test('requires 30 six-column clock observations with finite valid units, without synchronized-clock claims', () => {
  for (const value of [null, '', clockText.split('\n').slice(1).join('\n'), clockText + '\n' + clockText.split('\n')[0],
    clockText.replace('1905 MHz', 'NaN MHz'), clockText.replace('7001 MHz', '7001'),
    clockText.replace('80 %', '101 %'), clockText.replace('P0', 'unknown'), clockText.replace('50.46 W', ' W')]) {
    const input = fixture(); input.runs[0].clocks = value; assert.throws(() => analyze(input));
  }
});
test('nonzero RGB differences produce FAILimage; alpha and excluded diagnostic panels are not image evidence', () => {
  const input = fixture(), changed = pixels.slice();
  changed[(310 * 1577) * 4] = 3; input.runs[1].image.data = changed;
  const result = analyze(input); assert.equal(result.status, 'FAILimage');
  assert.equal(result.fullVsCandidate1.nonzero, 1); assert.equal(result.fullVsCandidate1.max, 3);
  const excluded = fixture(), outside = pixels.slice(); outside[0] = 255; outside[(310 * 1577) * 4 + 3] = 255;
  excluded.runs[1].image.data = outside; assert.equal(analyze(excluded).status, 'PASS');
});
test('directory loader uses canonical suffixes and decodes JPEGs with existing dependency', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'air-relief-runtime-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = fixture(), encoded = jpeg.encode(input.runs[0].image, 75).data;
  for (const r of input.runs) {
    await writeFile(join(dir, r.mode + '-report.json'), JSON.stringify(r.report));
    await writeFile(join(dir, r.mode + '-state.json'), JSON.stringify(r.state));
    await writeFile(join(dir, r.mode + '-clocks.csv'), r.clocks);
    await writeFile(join(dir, r.mode + '.jpg'), encoded);
  }
  const result = await analyzeReliefRuntimeDirectory(dir, revision, capability);
  assert.equal(result.status, 'PASS');
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'relief-runtime-analysis.json'), 'utf8')), result);
  for (const r of v4Fixture().runs) await writeFile(join(dir, r.mode + '-state.json'), JSON.stringify(r.state));
  const v4 = await analyzeReliefRuntimeDirectory(dir, revision, capability, 4);
  assert.equal(v4.status, 'PASS'); assert.equal(v4.packet.version, 4);
  await rm(join(dir, 'candidate2-report.json'));
  await assert.rejects(analyzeReliefRuntimeDirectory(dir, revision, capability), /ENOENT/);
});
