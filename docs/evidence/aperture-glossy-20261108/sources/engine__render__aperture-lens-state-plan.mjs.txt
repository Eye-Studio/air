import { packAperturePixelFrame } from './aperture-pixel-samples.mjs';

export const APERTURE_LENS_STATE_ABI = Object.freeze({ target: 'gbufHit3', format: 'rgba16float',
  channels: Object.freeze([2, 3]), quantizedBeforeTrace: true, additionalTextureBytes: 0,
  requiresExclusivePrimaryOwnership: true });

function denseIntegers(value, length) {
  return Array.isArray(value) && value.length === length
    && Array.from({ length }, (_, i) => Object.hasOwn(value, i)
      && Number.isSafeInteger(value[i]) && value[i] >= 0).every(Boolean);
}

/** Host ownership requirements only, not GPU generation or rendering acceptance.
 * Camera/coverage/optical uniforms must stay immutable across primary and consumers.
 * Hit3.xy remains UV; quantization of Hit3.zw must precede the primary trace. */
export function planApertureLensState({ sourceSize, viewRect, primaryOwner, lateRaster,
  primaryGeneration, sampleIndex, count, seed = 0, enabled = false } = {}) {
  if (typeof enabled !== 'boolean') throw RangeError('Lens-state enabled must be boolean');
  if (!enabled) return null;
  if (!denseIntegers(sourceSize, 2) || sourceSize.some(n => n < 1 || n > 65535)
      || !denseIntegers(viewRect, 4) || viewRect[2] < 1 || viewRect[3] < 1
      || viewRect[0] + viewRect[2] > sourceSize[0] || viewRect[1] + viewRect[3] > sourceSize[1])
    throw RangeError('Invalid lens-state source size or view rectangle');
  if (primaryOwner !== 'ray-aperture' || lateRaster !== false)
    throw RangeError('Lens state requires exclusive ray-aperture primary and explicit lateRaster:false');
  if (!Number.isSafeInteger(primaryGeneration) || primaryGeneration < 0)
    throw RangeError('Invalid lens-state primary generation');
  packAperturePixelFrame({ sampleIndex, count, seed, enabled });
  return Object.freeze({
    sourceSize: Object.freeze([...sourceSize]), viewRect: Object.freeze([...viewRect]),
    generation: primaryGeneration, generationNotGpuProof: true,
    storageFormat: APERTURE_LENS_STATE_ABI.format, lensChannels: APERTURE_LENS_STATE_ABI.channels,
    additionalTextureBytes: APERTURE_LENS_STATE_ABI.additionalTextureBytes,
    requiresQuantizationBeforeTrace: APERTURE_LENS_STATE_ABI.quantizedBeforeTrace,
    requiresExclusivePrimaryOwnership: APERTURE_LENS_STATE_ABI.requiresExclusivePrimaryOwnership,
    requiresImmutableOpticalFrame: true,
    frame: Object.freeze({ sampleIndex, count, seed, enabled }),
    qualityAccepted: false, performanceAccepted: false, ordinaryAccepted: false,
  });
}

/** Each call returns an owned mutable packet; the plan itself contains no typed arrays. */
export function packApertureLensStateFrame(plan) {
  if (!plan || plan.frame?.enabled !== true) throw RangeError('Enabled lens-state plan required');
  return packAperturePixelFrame(plan.frame);
}
