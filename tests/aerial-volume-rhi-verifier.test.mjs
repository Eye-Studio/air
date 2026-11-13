import test from 'node:test';
import assert from 'node:assert/strict';
import { AERIAL_VOLUME_CONFIG as config, verifyAerialVolumeRuntime as verify } from '../tools/verify-aerial-volume-rhi.mjs';

function fixture() {
  return {
    input: { aerialVolume: true, aerialRgbHDRComparison: true, diagnosticOnly: true, volumeConfig: { ...config } },
    runtime: { qaOnly: true, defaultActivated: false, installCount: 1, config: { ...config }, buildCount: 1,
      ownerCount: 12, layoutAdaptationCount: 2, encodeCount: 12, producerCount: 12, resolveCount: 12 },
    final: { errors: [], diagnostics: [], samples: Array.from({ length: 12 }, () => ({ gpuPassTruncated: false,
      gpuPassMs: { 'aerial-comparison-canonical': 1, 'aerial-volume-produce': 2, 'aerial-volume-resolve': 3 } })) },
  };
}
test('runtime evidence requires real paired comparison frames, not only ready pipelines', () => {
  assert.deepEqual(verify(fixture()), { comparisonFrames: 12, successfulEncodes: 12 });
  for (const mutate of [
    f => f.input.volumeConfig.depthSegments++, f => f.input.aerialRgbCost = true,
    f => f.runtime.encodeCount = 0, f => f.runtime.resolveCount--, f => f.runtime.layoutAdaptationCount = 1,
    f => f.runtime.defaultActivated = true, f => f.final.samples.pop(),
    f => delete f.final.samples[0].gpuPassMs['aerial-volume-produce'],
    f => f.final.samples[0].gpuPassMs['aerial-field-produce'] = 1,
    f => f.final.samples[0].gpuPassMs['aerial-volume-resolve'] = NaN,
    f => f.final.samples[0].gpuPassTruncated = true, f => f.final.errors.push('lost'),
  ]) { const value = fixture(); mutate(value); assert.throws(() => verify(value)); }
});

test('cost phase must explicitly retain fresh HDR and its prior qualified archive', () => {
  const f = fixture(); delete f.input.aerialRgbHDRComparison;
  f.input.aerialRgbCost = true; f.input.aerialPostCostHDR = true;
  f.input.aerialVolumeQualifiedHdrSha256 = 'a9e4aa0062b1171c69abdd6f8c6795b6da289840774f245f5b06c63c77af1991';
  assert.ok(verify({ ...f, phase: 'cost' }));
  assert.throws(() => verify(f));
  delete f.input.aerialPostCostHDR;
  assert.throws(() => verify({ ...f, phase: 'cost' }));
});

test('demand transport requires its third actual pass, preparation and encode receipt', () => {
  const f = fixture(); f.input.aerialVolumeDemand = true;
  Object.assign(f.runtime, { demandCulling: true, demandCount: 12, demandPipelineCount: 1 });
  for (const sample of f.final.samples) sample.gpuPassMs['aerial-volume-demand'] = .1;
  assert.ok(verify({ ...f, transport: 'demand' }));
  assert.throws(() => verify(f));
  delete f.final.samples[0].gpuPassMs['aerial-volume-demand'];
  assert.throws(() => verify({ ...f, transport: 'demand' }));
});
