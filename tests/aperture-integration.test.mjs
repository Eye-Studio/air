import test from 'node:test';
import assert from 'node:assert/strict';
import { packApertureIntegrationFrame, APERTURE_INTEGRATION_FRAME_BYTES, APERTURE_INTEGRATION_MAX_SAMPLES }
  from '../engine/render/aperture-integration-frame.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { exportApertureIntegration } from '../native/tools/export-aperture-integration.mjs';

const options = { sourceSize: [20, 12], targetSize: [23, 14], inputRect: [3, 0, 13, 9], outputRect: [5, 2, 13, 9],
  sampleIndex: 2, sampleCount: 3, enabled: true };
test('optical integration packet snapshots independent full-resolution view rectangles and sequence', () => {
  assert.equal(APERTURE_INTEGRATION_FRAME_BYTES, 48); assert.equal(APERTURE_INTEGRATION_MAX_SAMPLES, 4096);
  const input = structuredClone(options), bytes = packApertureIntegrationFrame(input); input.inputRect[0] = 0;
  assert.deepEqual(Array.from(new Uint32Array(bytes.buffer)), [3, 0, 13, 9, 5, 2, 13, 9, 2, 1, 3, 0]);
  assert.notEqual(bytes.buffer, packApertureIntegrationFrame(options).buffer);
});
test('invalid dimensions, sparse rectangles and noninteger or excessive sample sequences reject', () => {
  for (const delta of [{ sourceSize: [20, 0] }, { targetSize: [Infinity, 14] }, { inputRect: Array(4) },
    { outputRect: [0, 0, 12, 9] }, { inputRect: [10, 0, 13, 9] }, { sampleIndex: -1 }, { sampleIndex: 3 },
    { sampleCount: 0 }, { sampleCount: 4097 }, { sampleCount: 2.5 }, { enabled: 1 }])
    assert.throws(() => packApertureIntegrationFrame({ ...options, ...delta }), RangeError);
  assert.throws(() => packApertureIntegrationFrame(), RangeError);
});
test('shared tiny kernels reset explicitly, separate sample count from alpha and never reblur HDR', async () => {
  const { ray, manifest } = await loadRayTransport('glass');
  const accumulate = ray.createRayApertureAccumulateWGSL(), resolve = ray.createRayApertureResolveWGSL();
  for (const code of [accumulate, resolve]) {
    assert.equal((code.match(/@compute/g) || []).length, 1);
    assert.doesNotMatch(code, /traceScene|shadeInternal|finishOptics|textureSample/);
    assert.match(code, /texture_2d<u32>/);
    assert.ok(code.includes(`frame.params.z <= ${APERTURE_INTEGRATION_MAX_SAMPLES}u`));
  }
  assert.match(accumulate, /index == 0u/); assert.match(accumulate, /previous\.w != f32\(index\)/);
  assert.match(accumulate, /vec4f\(mean, count\)/); assert.match(accumulate, /rgba32float/);
  assert.match(accumulate, /textureDimensions\(meanIn\) >= size/);
  assert.match(accumulate, /textureDimensions\(meanOut\) < frame\.inputRect\.zw/);
  assert.match(resolve, /mean\.w == f32\(frame\.params\.z\)/);
  assert.match(resolve, /vec4f\(color, original\.a\)/);
  assert.equal(Array.from(manifest.PRO_RENDER_PASS_ORDER).some(id => id.includes('aperture')), false);
});

test('optional native integration exports are exact shared source, not startup or temporal activation', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'air-aperture-integration-'));
  try {
    const output = join(temp, 'new'), result = await exportApertureIntegration(output);
    assert.equal(result.records.length, 2); assert.equal(result.frameBytes, 48);
    assert.equal(result.maxSamples, APERTURE_INTEGRATION_MAX_SAMPLES);
    assert.equal(result.runtimeActivated, false); assert.equal(result.frameLocalNotTemporal, true);
    assert.equal(result.countIsPrivateNotOriginalAlpha, true); assert.equal(result.nagaValidated, false);
    const { ray } = await loadRayTransport('glass');
    for (const record of result.records) assert.equal(await readFile(join(output, record.file), 'utf8'), ray[record.factory]());
    await assert.rejects(exportApertureIntegration(output), /EEXIST/);
    const browser = await readFile(new URL('../env/browser/modules.mjs', import.meta.url), 'utf8');
    assert.ok(browser.includes("import '../../shaders/webgpu/ray-aperture-integration.js';"));
  } finally { await rm(temp, { recursive: true, force: true }); }
});
