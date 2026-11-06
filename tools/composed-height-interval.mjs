/**
 * QA-only REAL/F64 enclosure of canonical relief composition. Inputs are closed
 * [lo, hi] intervals of finite JS numbers; weights must already be in [0, 1].
 * This is NOT a portable WGSL, spatial mapping, source coverage, or GPU rounding
 * certificate. No actor/camera exclusivity is inferred, even for equal weights.
 * Overflow (including outward conversion overflow) fails closed by throwing.
 */

export function nextUp(value) {
  if (!Number.isFinite(value)) throw new RangeError('Expected finite F64');
  if (value === 0) return Number.MIN_VALUE;
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, value);
  bits.setBigUint64(0, bits.getBigUint64(0) + (value > 0 ? 1n : -1n));
  return bits.getFloat64(0);
}

export function nextDown(value) {
  return -nextUp(-value);
}

function interval(value, name = 'interval') {
  if (!Array.isArray(value) || value.length !== 2 ||
      !Number.isFinite(value[0]) || !Number.isFinite(value[1]) || value[0] > value[1]) {
    throw new TypeError(`${name} must be a finite ordered [lo, hi]`);
  }
  return [value[0], value[1]];
}

function weight(value, name) {
  const result = interval(value, name);
  if (result[0] < 0 || result[1] > 1) throw new RangeError(`${name} must be in [0, 1]`);
  return result;
}

function padded(lo, hi) {
  // One adjacent double encloses correctly-rounded arithmetic, even underflow.
  const result = [nextDown(lo), nextUp(hi)];
  if (!result.every(Number.isFinite)) throw new RangeError('F64 interval overflow');
  return result;
}

function zero(a) { return a[0] === 0 && a[1] === 0; }

export function intervalAdd(left, right) {
  const a = interval(left), b = interval(right);
  if (zero(a)) return b;
  if (zero(b)) return a;
  return padded(a[0] + b[0], a[1] + b[1]);
}

export function intervalSub(left, right) {
  const a = interval(left), b = interval(right);
  return intervalAdd(a, [-b[1], -b[0]]);
}

export function intervalMul(left, right) {
  const a = interval(left), b = interval(right);
  if (zero(a) || zero(b)) return [0, 0];
  const products = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
  return padded(Math.min(...products), Math.max(...products));
}

function stepF32(value, up) {
  if (value === 0) return up ? 2 ** -149 : -(2 ** -149);
  const bits = new DataView(new ArrayBuffer(4));
  bits.setFloat32(0, value);
  bits.setUint32(0, bits.getUint32(0) + ((value > 0) === up ? 1 : -1));
  return bits.getFloat32(0);
}

export function outwardF32(value) {
  const [lo, hi] = interval(value);
  let lower = Math.fround(lo), upper = Math.fround(hi);
  if (lower > lo) lower = stepF32(lower, false);
  if (upper < hi) upper = stepF32(upper, true);
  if (!Number.isFinite(lower) || !Number.isFinite(upper)) {
    throw new RangeError('No finite outward F32 interval');
  }
  return [lower, upper];
}

function mixAtWeight(parent, actor, w) {
  if (w === 0) return parent.slice();
  if (w === 1) return actor.slice();
  // Clamp only the mathematically proven complement range, never user weights.
  const complement = [Math.max(0, nextDown(1 - w)), Math.min(1, nextUp(1 - w))];
  return intervalAdd(intervalMul(parent, complement), intervalMul(actor, [w, w]));
}

function mix(parent, actor, w) {
  // Mix is multiaffine: extrema occur at weight endpoints. Keep w and 1-w
  // correlated here; this says nothing about actor/camera exclusivity in v4.
  const lower = mixAtWeight(parent, actor, w[0]);
  const upper = mixAtWeight(parent, actor, w[1]);
  return [Math.min(lower[0], upper[0]), Math.max(lower[1], upper[1])];
}

/**
 * v1/v2: parent; v3: mix(parent, actor, actorWeight);
 * v4: mix(parent, actor, actorWeight)
 *       + (camera - parent) * cameraWeight * actorMask.
 * All fields for the selected version are required, including inactive sources.
 * Unknown keys/versions are errors; no external exclusivity claim is accepted.
 */
export function composeHeightInterval(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Expected composition object');
  }
  const { version } = input;
  if (![1, 2, 3, 4].includes(version)) throw new RangeError('Unknown composition version');
  const keys = ['version', 'parent'];
  if (version >= 3) keys.push('actor', 'actorWeight');
  if (version === 4) keys.push('camera', 'cameraWeight', 'actorMask');
  if (Object.keys(input).some(key => !keys.includes(key))) throw new TypeError('Unknown composition field');
  const parent = interval(input.parent, 'parent');
  let f64 = parent;
  if (version >= 3) {
    const actor = interval(input.actor, 'actor');
    const actorWeight = weight(input.actorWeight, 'actorWeight');
    if (version === 4) {
      const camera = interval(input.camera, 'camera');
      const cameraWeight = weight(input.cameraWeight, 'cameraWeight');
      const actorMask = weight(input.actorMask, 'actorMask');
      f64 = mix(parent, actor, actorWeight);
      // Preserve exact zero gates without evaluating an irrelevant difference.
      if (!zero(cameraWeight) && !zero(actorMask)) {
        f64 = intervalAdd(f64, intervalMul(intervalMul(
          intervalSub(camera, parent), cameraWeight), actorMask));
      }
    } else {
      f64 = mix(parent, actor, actorWeight);
    }
  }
  return {
    f64,
    f32: outwardF32(f64),
    arithmetic: 'REAL/F64 outward enclosure',
    inferredExclusivity: false,
    portableWgslCertificate: false,
    mappingCertificate: false,
  };
}
