export const DOF_PREFILTER_FRAME_BYTES = 48;

function size(value, name) {
  if (!Array.isArray(value) || value.length !== 2
    || !value.every(v => Number.isSafeInteger(v) && v > 0 && v <= 0x7fffffff)) {
    throw RangeError(`Invalid DOF ${name} size`);
  }
}

function rectangle(value, bounds, name) {
  if (!Array.isArray(value) || value.length !== 4
    || !value.every(v => Number.isSafeInteger(v) && v >= 0 && v <= 0x7fffffff)
    || value[2] === 0 || value[3] === 0
    || value[0] + value[2] > bounds[0] || value[1] + value[3] > bounds[1]) {
    throw RangeError(`Invalid DOF ${name} rectangle`);
  }
}

/** Immutable byte snapshot; source/output view rectangles remain independently owned. */
export function packDofPrefilterFrame({ sourceSize, targetSize, inputRect, outputRect,
  apertureDiameter, focusDistance, fovScale, renderHeight }) {
  size(sourceSize, 'source'); size(targetSize, 'target');
  rectangle(inputRect, sourceSize, 'input'); rectangle(outputRect, targetSize, 'output');
  if (outputRect[2] !== Math.ceil(inputRect[2] / 2) || outputRect[3] !== Math.ceil(inputRect[3] / 2)) {
    throw RangeError('DOF prefilter output must be per-view ceil-half size');
  }
  const optics = [apertureDiameter, focusDistance, fovScale, renderHeight];
  if (!optics.every(v => Number.isFinite(v) && Number.isFinite(Math.fround(v)))
    || apertureDiameter < 0 || !(focusDistance > 0) || !(fovScale > 0)
    || renderHeight !== inputRect[3]) {
    throw RangeError('Invalid DOF prefilter optics');
  }
  const packet = new ArrayBuffer(DOF_PREFILTER_FRAME_BYTES);
  new Uint32Array(packet, 0, 8).set([...inputRect, ...outputRect]);
  new Float32Array(packet, 32, 4).set(optics);
  return new Uint8Array(packet);
}
