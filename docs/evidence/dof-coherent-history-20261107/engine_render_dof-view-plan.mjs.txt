import { packDofPrefilterFrame } from './dof-prefilter-frame.mjs';
import { packDofGatherFrame } from './dof-gather-frame.mjs';

/** Separate-eye target plan only; no GPU resources or frame acceptance policy. */
export function planDofView({ sourceSize, inputRect, mode, seed = 0,
  apertureDiameter, focusDistance, fovScale } = {}) {
  for (const [value, length] of [[sourceSize, 2], [inputRect, 4]]) {
    if (!Array.isArray(value) || value.length !== length ||
        !Array.from({ length }, (_, i) => Object.hasOwn(value, i)).every(Boolean)) {
      throw RangeError('DOF dimensions and rectangle must be dense arrays');
    }
  }
  if (sourceSize.some(v => !Number.isSafeInteger(v) || v < 1 || v > 65535)) {
    throw RangeError('DOF source dimensions must be 1..65535');
  }
  const size = Object.freeze([Math.ceil(inputRect[2] / 2), Math.ceil(inputRect[3] / 2)]);
  const frameBytes = packDofPrefilterFrame({ sourceSize, targetSize: size, inputRect,
    outputRect: [0, 0, ...size], apertureDiameter, focusDistance, fovScale, renderHeight: inputRect[3] });
  if (!(Math.fround(focusDistance) > 0) || !(Math.fround(fovScale) > 0)) {
    throw RangeError('DOF positive optics must remain positive in the GPU packet');
  }
  const gatherBytes = packDofGatherFrame({ size, mode, seed });
  const mipSizes = [size];
  while (mipSizes.length < 6) {
    const [w, h] = mipSizes.at(-1);
    if (w === 1 && h === 1) break;
    mipSizes.push(Object.freeze([Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2))]));
  }
  const mipArea = mipSizes.reduce((sum, [w, h]) => sum + w * h, 0);
  return Object.freeze({ frameBytes, gatherBytes, size, mipSizes: Object.freeze(mipSizes),
    textureBytes: 8 * (4 * mipArea + 2 * size[0] * size[1]), uniformBytes: 64 });
}
