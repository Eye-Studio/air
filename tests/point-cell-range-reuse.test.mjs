import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { reusePointCellRanges } from '../tools/point-cell-range-reuse.mjs';
import { analyzePointCellRangeReplay } from '../tools/analyze-point-cell-range-replay.mjs';

test('cell range source retains exact reduction, key and root-only invalid lifetime', async () => {
  const loaded = await loadRayTransport('specular'), range = loaded.window.EngineWgslModuleSelector.functionRange;
  const source = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, {
    maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
    lineLighting: false, cloudTransport: false, reliefSourceCapability: 'single-point-v3',
    reliefDirectionalBounds: true, solarParentDirectionalBounds: true, pointSampleFusion: true,
  }).files['specular-expand.wgsl'];
  const candidate = reusePointCellRanges(source, range);
  const local = range(source, 'pointFusionLocalTrace').text;
  const loop = local.slice(local.indexOf('  for (var y = 0u; y < 4u; y++) {'), local.indexOf('  // Bilinear derivatives'));
  assert.ok(candidate.includes(loop));
  assert.ok(candidate.includes('let key = vec3u(d, first.x, first.y)'));
  assert.ok(range(candidate, 'intersectGlobalReliefDistance').text.includes('var cell: PointCellRangeReuse;'));
  assert.equal((candidate.match(/&cell\)/g) ?? []).length, 2);
  assert.ok(candidate.indexOf('(*cell).valid = 1u;') > candidate.indexOf(loop));
  for (const name of ['globalReliefField', 'globalReliefNormal', 'pointFusionField', 'pointFusionDistance']) {
    assert.equal(range(candidate, name).text, range(source, name).text);
  }
  assert.throws(() => reusePointCellRanges(candidate, range));
  assert.throws(() => reusePointCellRanges(source.replace(local,
    local.replace('var y = 0u; y < 4u', 'var y = 0u; y < 3u')), range));
});
function reports(candidateMs = 9) {
  return Array.from({ length: 40 }, (_, i) => ({ repeat: i, backend: 'Vulkan', actualOutputSha256: 'a'.repeat(64),
    adapter: 'test-adapter', capture: 'test-capture', expectedOutputSha256: 'b'.repeat(64),
    differences: { nonfiniteActualHalfWords: 0 }, queryCounterDiagnostic: { baselineOutputSha256: 'a'.repeat(64),
      sameBackendExact: true, sourceCounterFree: true, warmup: i < 8,
      candidateArm: i % 4 === 1 || i % 4 === 2, gpuDispatchMs: i % 4 === 1 || i % 4 === 2 ? candidateMs : 10 } }));
}
test('cell range cost gate retains all rows, fixed thresholds and quality prerequisite', () => {
  assert.equal(analyzePointCellRangeReplay(reports()).costGatePassed, true);
  assert.equal(analyzePointCellRangeReplay(reports()).pairedMedianRatio, .9);
  assert.equal(analyzePointCellRangeReplay(reports()).candidateWins, 16);
  assert.equal(analyzePointCellRangeReplay(reports(9.9)).costGatePassed, false);
  for (const field of ['sameBackendExact', 'sourceCounterFree']) {
    const r = reports(); r[39].queryCounterDiagnostic[field] = false;
    assert.throws(() => analyzePointCellRangeReplay(r));
  }
  const changed = reports(); changed[20].actualOutputSha256 = 'b'.repeat(64);
  assert.throws(() => analyzePointCellRangeReplay(changed));
  for (const field of ['adapter', 'capture', 'expectedOutputSha256']) {
    const mixed = reports(); mixed[30][field] = 'different';
    assert.throws(() => analyzePointCellRangeReplay(mixed));
  }
  assert.throws(() => analyzePointCellRangeReplay(reports().slice(1)));
});
test('retained actual forty-run evidence and exact candidate source remain independently reproducible', async () => {
  const read = name => readFile(new URL('../docs/evidence/' + name, import.meta.url));
  const raw = JSON.parse(gunzipSync(await read('point-cell-range-712-reports-20261105.json.gz')));
  const expected = JSON.parse(await read('point-cell-range-712-cost-final-20261105.json'));
  assert.deepEqual(analyzePointCellRangeReplay(raw), expected);
  assert.equal(expected.productionAccepted, false);
  assert.equal(expected.candidateWins, 8);
  const plan = JSON.parse(gunzipSync(await read('point-cell-range-712-request-20261105.json.gz')));
  assert.equal(createHash('sha256').update(plan.code).digest('hex'), plan.codeSha256);
  assert.equal(plan.codeSha256, '4a793343e7641b16f1e141acbc2d7984bdff75aeba3cd79f7b9dd4a7422493b6');
});
