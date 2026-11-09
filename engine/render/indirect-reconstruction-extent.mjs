import { planIndirectContinuation } from './indirect-continuation-plan.mjs';

/** CPU-only admission for reconstruction's full-resolution exact fallback.
 * Limits belong to one device; create a new gate when that device changes.
 */
export function createIndirectReconstructionExtentGate(limits = {}) {
  let lastWidth;
  let lastHeight;
  let cached = false;
  let hasExtent = false;
  return function qualifies(width, height) {
    if (hasExtent && Object.is(width, lastWidth) && Object.is(height, lastHeight)) return cached;
    hasExtent = true;
    lastWidth = width;
    lastHeight = height;
    cached = false;
    try {
      const textureLimit = limits.maxTextureDimension2D ?? 16384;
      const bufferLimit = limits.maxBufferSize ?? 256 * 1024 * 1024;
      const storageLimit = limits.maxStorageBufferBindingSize ?? 128 * 1024 * 1024;
      const bytes = width * height * 4;
      if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)
        || width <= 0 || height <= 0 || width > textureLimit || height > textureLimit
        || !Number.isSafeInteger(bytes) || bytes > Math.min(bufferLimit, storageLimit)
        || !(limits.maxStorageTexturesPerShaderStage >= 6)) return false;
      // Validate all exact-fill tiles, not just the quarter-sized sparse plan.
      planIndirectContinuation({ width, height,
        alignment: limits.minUniformBufferOffsetAlignment ?? 256,
        maxTiles: 4096, maxBufferSize: bufferLimit });
      cached = true;
    } catch {
      // Invalid bounds or planner rejection must keep the canonical route.
    }
    return cached;
  };
}
