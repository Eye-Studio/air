export const DOF_REACTIVE_MAX_RADIUS = 384;

function axisRadius(full, dimensions) {
  const base = dimensions[0];
  let stride = 1, span = 1, reach = 0;
  for (let level = 0; level < dimensions.length; level++) {
    if (level) {
      const previous = dimensions[level - 1];
      if (previous > 1) {
        span += (previous % 2 === 0 ? 1 : 2) * stride;
        stride *= 2;
      }
    }
    const coarse = dimensions[level];
    for (let j = 0; j < coarse; j++) {
      // Include zero-weight boundary taps too. Integer numerators avoid losing
      // a receiver at an exactly representable bilinear support boundary.
      const firstReceiver = Math.max(0, Math.ceil(((4 * j - 2) * base - coarse) / (2 * coarse)));
      const lastReceiver = Math.min(full - 1, Math.floor(((4 * j + 6) * base - coarse) / (2 * coarse)));
      if (firstReceiver > lastReceiver) continue;
      const firstSource = Math.min(full - 1, 2 * stride * j);
      const lastSource = Math.min(full - 1, 2 * (stride * j + span) - 1);
      reach = Math.max(reach, lastReceiver - firstSource, lastSource - firstReceiver);
    }
  }
  const ratioBound = Math.ceil(Math.max(36, 3 * base / dimensions.at(-1) + 4));
  const radius = Math.min(full - 1, Math.max(36, ratioBound, Math.ceil(reach + 4)));
  if (radius > DOF_REACTIVE_MAX_RADIUS) throw RangeError('DOF reactive support exceeds shared tile capacity');
  return radius;
}

/** Current image-domain DOF support only, not world transport or temporal reprojection. */
export function planDofReactiveView({ inputRect } = {}) {
  if (!Array.isArray(inputRect) || inputRect.length !== 4) throw RangeError('Invalid DOF reactive rectangle');
  for (let i = 0; i < 4; i++) if (!Object.hasOwn(inputRect, i) || !Number.isSafeInteger(inputRect[i]) ||
      inputRect[i] < (i < 2 ? 0 : 1) || inputRect[i] > 65535) throw RangeError('Invalid DOF reactive rectangle');
  if (inputRect[0] + inputRect[2] > 65535 || inputRect[1] + inputRect[3] > 65535)
    throw RangeError('DOF reactive rectangle exceeds source dimension bound');
  const size = Object.freeze(inputRect.slice(2));
  const mipSizes = [Object.freeze(size.map(n => Math.ceil(n / 2)))];
  while (mipSizes.length < 6 && mipSizes.at(-1).some(n => n > 1))
    mipSizes.push(Object.freeze(mipSizes.at(-1).map(n => Math.max(1, Math.floor(n / 2)))));
  const radii = Object.freeze(size.map((n, axis) => axisRadius(n, mipSizes.map(s => s[axis]))));
  const frameBytes = new Uint8Array(new Uint32Array([...inputRect, ...radii, 0, 0]).buffer);
  return Object.freeze({ size, radii, mipSizes: Object.freeze(mipSizes), frameBytes,
    textureBytes: 3 * size[0] * size[1] * 4, uniformBytes: 32,
    workgroups: Object.freeze({ reactiveSeed: Object.freeze(size.map(n => Math.ceil(n / 8))),
      reactiveHorizontal: Object.freeze([Math.ceil(size[0] / 128), size[1]]),
      reactiveVertical: Object.freeze([size[0], Math.ceil(size[1] / 128)]) }) });
}
