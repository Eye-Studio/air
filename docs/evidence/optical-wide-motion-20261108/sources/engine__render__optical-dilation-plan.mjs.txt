/** Exact integer support for separable boolean OR dilation. Three taps at
 * -d, 0, +d extend [-s,s] without holes when d<=2s+1. Powers of two plus
 * a final residual sum to the requested radius, never a rounded-up radius.
 * Consumers ping-pong distinct masks and use clamp-to-edge sampling. */
export function planOpticalDilation(options = {}) {
  const keys = ['width', 'height', 'radiusX', 'radiusY'];
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || Reflect.ownKeys(options).length !== keys.length || !keys.every(k => Object.hasOwn(options, k)))
    throw TypeError('Optical dilation requires exact extent/radius fields');
  const { width, height, radiusX, radiusY } = options;
  if (![width, height].every(n => Number.isInteger(n) && n >= 1 && n <= 16384) || width * height > 4 * 1024 ** 2)
    throw RangeError('Optical dilation extent exceeds bounded view');
  if (!Number.isInteger(radiusX) || radiusX < 0 || radiusX >= width
    || !Number.isInteger(radiusY) || radiusY < 0 || radiusY >= height)
    throw RangeError('Optical dilation radius must fit its axis');
  const steps = [];
  for (const [axis, radius] of [[0, radiusX], [1, radiusY]]) {
    let remaining = radius, distance = 1;
    while (remaining > 0) {
      const d = Math.min(distance, remaining), step = [0, 0]; step[axis] = d;
      steps.push(Object.freeze(step)); remaining -= d; distance *= 2;
    }
  }
  return Object.freeze(steps);
}
