import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildParentLocalGridCache, planParentLocalGridCache } from '../../engine/world/parent-local-grid-cache.mjs';

// QA-only owner. Budgets count owned CPU arrays and texture payload, not driver
// staging or the caller's existing packet. No runtime cache lifecycle implied.
export function createParentCacheTextures(device, field, { own, maxCpuBytes = 224 * 1024 * 1024,
  maxGpuBytes = 96 * 1024 * 1024 } = {}) {
  assert.equal(typeof own, 'function');
  assert.ok(Number.isSafeInteger(maxCpuBytes) && maxCpuBytes >= 0 && Number.isSafeInteger(maxGpuBytes) && maxGpuBytes >= 0);
  assert.equal(field.length, 12886552);
  const dimensions = [[field.readFloatLE(8), field.readFloatLE(12)], [602, 602]];
  const plans = dimensions.map(([width, height]) => planParentLocalGridCache({ width, height, maxBytes: maxCpuBytes }));
  const gpuBytes = plans.reduce((sum, p) => sum + p.atlasBytes, 0);
  const cpuBytes = 2 * gpuBytes + plans.reduce((sum, p) => sum + p.sourceBytes, 0) + field.length;
  assert.ok(gpuBytes <= maxGpuBytes && cpuBytes <= maxCpuBytes, 'Combined cache CPU/GPU budget exceeded');
  assert.ok(plans.every(p => p.atlasWidth <= device.limits.maxTextureDimension2D
    && p.atlasHeight <= device.limits.maxTextureDimension2D), 'Cache atlas exceeds device dimensions');
  const fieldSha256 = createHash('sha256').update(field).digest('hex');
  assert.equal(fieldSha256, '77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945');
  const start = performance.now();
  const packet = new Float32Array(field.buffer.slice(field.byteOffset, field.byteOffset + field.length));
  const textures = plans.map((plan, i) => {
    const offset = i ? packet[9] : 16;
    const cache = buildParentLocalGridCache({ data: packet.subarray(offset, offset + plan.width * plan.height),
      width: plan.width, height: plan.height, maxBytes: maxCpuBytes });
    const data = cache.copyAtlas();
    const texture = own(device.createTexture({ label: `qa-parent-cache-${i}`, size: [plan.atlasWidth, plan.atlasHeight],
      format: 'rgba32float', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING }));
    device.queue.writeTexture({ texture }, data, { bytesPerRow: plan.atlasWidth * 16, rowsPerImage: plan.atlasHeight },
      [plan.atlasWidth, plan.atlasHeight]);
    return texture;
  });
  return { textures, metadata: { fieldSha256, gpuBytes, cpuArrayBudgetBytes: cpuBytes, maxGpuBytes, maxCpuBytes,
    plans, cpuPrepareAndUploadApiMs: performance.now() - start, runtimeAdmitted: false } };
}
