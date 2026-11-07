import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-dof-disc-gather.js', import.meta.url), 'utf8'), context);
const source = context.window.EngineShaderChunks.webgpuRay.createRayDofDiscGatherWGSL();

test('disc count lookup exactly normalizes every admitted integer lattice', () => {
  const counts = source.match(/const DISC_COUNTS = array<u32, 257>\(([^)]+)\);/)[1].split(',').map(s => Number(s.trim().slice(0, -1)));
  assert.equal(counts.length, 257);
  for (let squared = 0; squared <= 256; squared++) {
    let count = 0;
    for (let y = -16; y <= 16; y++) for (let x = -16; x <= 16; x++) if (x * x + y * y <= squared) count++;
    assert.equal(counts[squared], count);
  }
  assert.equal(counts[0], 1); assert.equal(counts[1], 5); assert.equal(counts[144], 441); assert.equal(counts[256], 797);
});
test('disc reads unmixed source color and radius before exact radius-specific admission', () => {
  assert.match(source, /let squared = vec2u\(floor\(radii \* radii \* 0\.25\)\)/);
  for (const field of ['x', 'y']) assert.match(source, new RegExp(`distanceSquared <= squared\\.${field}`));
  assert.match(source, /textureLoad\(nearIn, p, 0\) \/ f32\(DISC_COUNTS\[squared\.x\]\)/);
  assert.match(source, /textureLoad\(farIn, p, 0\) \/ f32\(DISC_COUNTS\[squared\.y\]\)/);
  assert.doesNotMatch(source, /textureSampleLevel|sin\(|cos\(/);
  assert.match(source, /textureGather\(0, radiusIn, layerSampler, uv\)/);
});
test('disc remains an explicit browser candidate; ordinary factories are not replaced', () => {
  const host = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  assert.match(host, /gather: coherent \? ray\.createRayDofCoherentGatherWGSL : layeredDofKernel === 'area' \? ray\.createRayDofAreaGatherWGSL\s*: layeredDofKernel === 'disc' \? ray\.createRayDofDiscGatherWGSL : ray\.createRayDofBinnedGatherWGSL/);
  const chunks = readFileSync(new URL('../env/browser/modules.mjs', import.meta.url), 'utf8');
  assert.match(chunks, /import '\.\.\/\.\.\/shaders\/webgpu\/ray-dof-disc-gather\.js'/);
});
