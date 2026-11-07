import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { packDofGatherFrame, DOF_GATHER_FRAME_BYTES } from '../engine/render/dof-gather-frame.mjs';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-dof-gather.js', import.meta.url), 'utf8'), context);
const source = context.window.EngineShaderChunks.webgpuRay.createRayDofGatherWGSL();

test('gather packet is a bounded immutable per-view16B snapshot', () => {
  const size = [17, 9];
  const bytes = packDofGatherFrame({ size, mode: 3, seed: 0xffffffff }); size[0] = 2;
  assert.equal(bytes.length, DOF_GATHER_FRAME_BYTES);
  assert.deepEqual([...new Uint32Array(bytes.buffer)], [17, 9, 3, 0xffffffff]);
  for (const options of [{ size: [0, 1], mode: 1 }, { size: [65536, 1], mode: 1 },
    { size: [2, 1], mode: 0 }, { size: [2, 1], mode: 4 }, { size: [2, 1], mode: 2, seed: -1 },
    { size: [2, 1], mode: 1, seed: 2 ** 32 }]) assert.throws(() => packDofGatherFrame(options), RangeError);
});

test('gather starts empty and averages the whole aperture, never accepted taps only', () => {
  assert.match(source, /var nearLayer = vec4f\(0\.0\)/);
  assert.match(source, /var farLayer = vec4f\(0\.0\)/);
  assert.match(source, /areaWeight \/ f32\(nearCount\)/);
  assert.match(source, /sourceRadius \* sourceRadius/);
  assert.match(source, /textureSampleLevel\(farIn, layerSampler, sampleUv, farLod\) \/ f32\(farCount\)/);
  assert.match(source, /sqrt\(\(f32\(i\) \+ 0\.5\) \/ f32\(nearCount\)\)/);
  assert.doesNotMatch(source, /acc = fx|wsum|proOutputRadiance|traceScene|3200/);
});

test('layer footprints use mip filtering, explicit LOD and a quantization support allowance', () => {
  assert.match(source, /log2\(max\(radius \/ sqrt\(f32\(count\)\), 1\.0\)\)/);
  assert.match(source, /u32\(ceil\(nearLod\)\)/);
  assert.match(source, /radius\) \* 1\.0009765625/);
  assert.match(source, /textureNumLevels\(radiusIn\) < requiredLevels/);
  assert.match(source, /nearLayer = nearLayer \/ max\(nearLayer\.a, 1\.0\)/);
  assert.match(source, /if \(mode == 2u\)/);
  assert.match(source, /i < 32u/);
  for (let i = 0; i <= 6; i++) assert.equal((source.match(new RegExp(`@binding\\(${i}\\)`, 'g')) || []).length, 1);
});
