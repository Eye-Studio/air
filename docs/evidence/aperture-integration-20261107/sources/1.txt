export const APERTURE_INTEGRATION_FRAME_BYTES = 48;
export const APERTURE_INTEGRATION_MAX_SAMPLES = 4096;

function dense(value, length) {
  return Array.isArray(value) && value.length === length
    && Array.from({ length }, (_, i) => Object.hasOwn(value, i)).every(Boolean);
}
function size(value) {
  if (!dense(value, 2) || !value.every(v => Number.isSafeInteger(v) && v > 0 && v <= 65535))
    throw RangeError('Invalid optical integration target size');
}
function rectangle(value, bounds) {
  if (!dense(value, 4) || !value.every(v => Number.isSafeInteger(v) && v >= 0 && v <= 65535)
      || value[2] === 0 || value[3] === 0 || value[0] + value[2] > bounds[0] || value[1] + value[3] > bounds[1])
    throw RangeError('Invalid optical integration rectangle');
}

/** One frame's equal-weight optical quadrature, never temporal history. */
export function packApertureIntegrationFrame({ sourceSize, targetSize, inputRect, outputRect,
  sampleIndex = 0, sampleCount = 1, enabled = false } = {}) {
  size(sourceSize); size(targetSize); rectangle(inputRect, sourceSize); rectangle(outputRect, targetSize);
  if (inputRect[2] !== outputRect[2] || inputRect[3] !== outputRect[3]
      || typeof enabled !== 'boolean' || !Number.isInteger(sampleCount) || sampleCount < 1
      || sampleCount > APERTURE_INTEGRATION_MAX_SAMPLES || !Number.isInteger(sampleIndex)
      || sampleIndex < 0 || sampleIndex >= sampleCount) throw RangeError('Invalid optical integration sequence');
  return new Uint8Array(new Uint32Array([...inputRect, ...outputRect, sampleIndex, enabled ? 1 : 0, sampleCount, 0]).buffer);
}
