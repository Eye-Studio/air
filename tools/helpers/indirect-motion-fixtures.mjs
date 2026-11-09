const sub = (a, b) => a.map((v, i) => v - b[i]);
const add = (a, b) => a.map((v, i) => v + b[i]);
const scale = (a, s) => a.map(v => v * s);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => {
  const length = Math.hypot(...a);
  if (!Number.isFinite(length) || length <= 1e-12) throw new RangeError('Degenerate motion direction');
  return scale(a, 1 / length);
};

function vector(value, name) {
  if (!(Array.isArray(value) || value instanceof Float64Array) || value.length !== 3 ||
      ![0, 1, 2].every(i => Object.hasOwn(value, i) && Number.isFinite(value[i]))) {
    throw new TypeError(`${name} must be a dense finite F64 vector`);
  }
  return Array.from(value);
}

function validateBasis({ forward, right, up }) {
  for (const axis of [forward, right, up]) {
    if (Math.abs(Math.hypot(...axis) - 1) > 2e-6) throw new RangeError('Basis must be unit length');
  }
  if ([dot(forward, right), dot(forward, up), dot(right, up)].some(v => Math.abs(v) > 2e-6) ||
      dot(cross(forward, right), up) < 1 - 2e-6) {
    throw new RangeError('Basis must be orthonormal with forward cross right = up');
  }
}

function lookBasis(direction, localUp) {
  const forward = norm(direction), right = norm(cross(localUp, forward));
  const basis = { forward, right, up: norm(cross(forward, right)) };
  validateBasis(basis);
  return basis;
}

/** CPU-only, metric moving-view packets. No scene loading, device or GPU work.
 * Records/origins are frozen; each mutable Float32Array is independently owned.
 * Frame 3 advances from frame 2, then yaws +8 degrees around the original up.
 */
export function buildIndirectMotionFrames({ frame, metadata, bodyCenter } = {}) {
  if (!(frame instanceof Float32Array) || frame.length !== 128 || !frame.every(Number.isFinite)) {
    throw new TypeError('frame must be a finite Float32Array(128)');
  }
  if (frame[119] !== 1 && frame[119] !== -1) throw new RangeError('unitYSign must be +/-1');
  if (frame[107] !== 0) throw new RangeError('coverage word 107 must be zero');
  if (!Number.isInteger(frame[123]) || frame[123] < 0 || frame[123] > 0xffffff) {
    throw new RangeError('Invalid input sample serial');
  }
  if (!metadata || !Number.isFinite(metadata.radius) || metadata.radius <= 0) {
    throw new RangeError('metadata.radius must be finite and positive');
  }
  const origin = vector(metadata.origin, 'origin');
  const camera = vector(metadata.camera, 'camera'), target = vector(metadata.target, 'target');
  const cameraWorld = vector(metadata.cameraWorld, 'cameraWorld');
  const targetWorld = vector(metadata.targetWorld, 'targetWorld');
  const center = vector(bodyCenter, 'bodyCenter');
  const basis = Object.fromEntries(['forward', 'right', 'up'].map(name =>
    [name, vector(metadata.basis?.[name], `basis.${name}`)]));
  validateBasis(basis);
  for (const [local, world] of [[camera, cameraWorld], [target, targetWorld]]) {
    for (let i = 0; i < 3; i++) {
      if (Math.abs(local[i] - (world[i] - origin[i])) >
          4 * Number.EPSILON * Math.max(1, Math.abs(world[i]), Math.abs(origin[i]))) {
        throw new RangeError('Local/world metadata mismatch');
      }
    }
  }
  for (const [offset, values] of [[4, camera], [72, basis.forward], [76, basis.right], [80, basis.up]]) {
    if (values.some((v, i) => frame[offset + i] !== Math.fround(v))) {
      throw new RangeError('Packed camera/basis metadata mismatch');
    }
  }
  const towardTarget = sub(target, camera);
  if (dot(norm(towardTarget), basis.forward) < 1 - 2e-6) throw new RangeError('Target/basis mismatch');
  // World metadata may already have rounded away fractional local positions.
  // Use canonical local deltas and subtract F64 anchors before adding the eye.
  const bodyRelative = add(sub(origin, center), camera);
  const lateral = add(scale(basis.right, .6), scale(basis.up, .15));
  const secondDirection = sub(towardTarget, lateral);
  const secondBasis = lookBasis(secondDirection, basis.up);
  if (Math.hypot(...secondDirection) <= .7) throw new RangeError('Target too close for .7m advance');
  const thirdOffset = add(lateral, scale(secondBasis.forward, .7));
  const remaining = sub(towardTarget, thirdOffset);
  const angle = 8 * Math.PI / 180;
  const yawed = add(add(scale(remaining, Math.cos(angle)), scale(cross(basis.up, remaining), Math.sin(angle))),
    scale(basis.up, dot(basis.up, remaining) * (1 - Math.cos(angle))));
  const specs = [
    ['baseline', null, null, null, 'Original primary frame; sample serial 1.'],
    ['lateral-look', lateral, secondDirection, secondBasis, 'Camera +0.6m original right, +0.15m original up; fixed world target.'],
    ['advance-yaw', thirdOffset, yawed, lookBasis(yawed, basis.up), 'From lateral view, advance 0.7m toward target, then yaw +8deg around original local up.'],
  ];
  return Object.freeze(specs.map(([name, offset, direction, viewBasis, description], index) => {
    const owned = new Float32Array(frame);
    if (offset) {
      owned.set(add(camera, offset), 4);
      owned[11] = Math.hypot(...direction);
      owned[59] = Math.hypot(...add(bodyRelative, offset)) - metadata.radius;
      owned.set(viewBasis.forward, 72); owned.set(viewBasis.right, 76); owned.set(viewBasis.up, 80);
    }
    owned[123] = index + 1;
    if (!owned.every(Number.isFinite) || owned[11] <= 0) throw new RangeError('Motion frame overflows or has invalid focus');
    validateBasis({ forward: [...owned.slice(72, 75)], right: [...owned.slice(76, 79)], up: [...owned.slice(80, 83)] });
    return Object.freeze({ name, frame: owned, renderOrigin: Object.freeze([...origin]), description });
  }));
}
