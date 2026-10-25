const AXES = ['x', 'y', 'z'];
const ORTHONORMAL_EPS = 1e-8;
const DISTANCE_MIN = 40;
const DISTANCE_MAX = 2000;

function vec3(value, name) {
  if (!value || !AXES.every((k) => Number.isFinite(value[k]))) {
    throw new RangeError(`Invalid ${name}`);
  }
  return { x: value.x, y: value.y, z: value.z };
}

function asTriple(v) {
  return [v.x, v.y, v.z];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function validateSnapshot(snapshot) {
  if (!(snapshot instanceof Float64Array) || snapshot.length !== 20 || snapshot[0] !== 1
    || ![...snapshot].every((v, i) => Number.isFinite(v) || (i === 17 && v === Infinity))) {
    throw new RangeError('Rocket snapshot ABI1 required');
  }
}

function validateBasis(basis) {
  const forward = vec3(basis?.forward, 'forward');
  const right = vec3(basis?.right, 'right');
  const up = vec3(basis?.up, 'up');
  const f = asTriple(forward);
  const r = asTriple(right);
  const u = asTriple(up);
  for (const axis of [f, r, u]) {
    if (Math.abs(dot(axis, axis) - 1) > ORTHONORMAL_EPS) {
      throw new RangeError('Nonunit camera basis');
    }
  }
  if ([dot(r, f), dot(r, u), dot(f, u)].some((v) => Math.abs(v) > ORTHONORMAL_EPS)) {
    throw new RangeError('Nonorthogonal camera basis');
  }
  // Usual look basis: right=+X, up=+Y, forward=+Z; cross(forward, right) = up.
  if (dot(cross(f, r), u) < 1 - ORTHONORMAL_EPS) {
    throw new RangeError('Degenerate camera basis');
  }
  return { forward, right, up };
}

function validateDistance(distance) {
  if (!Number.isFinite(distance) || distance < DISTANCE_MIN || distance > DISTANCE_MAX) {
    throw new RangeError('Follow distance must be finite in [40,2000] m');
  }
  return distance;
}

/**
 * Host-independent rocket follow camera.
 * Target tracks active vehicle (snapshot[1..3]) + bodyCenter; eye orbits on requested look basis.
 * Local offset is applied before bodyCenter for large-world f64 precision.
 */
export function rocketFollowCameraView(snapshot, bodyCenter, basis, distance) {
  validateSnapshot(snapshot);
  const center = vec3(bodyCenter, 'bodyCenter');
  const look = validateBasis(basis);
  const d = validateDistance(distance);
  const localX = snapshot[1];
  const localY = snapshot[2];
  const localZ = snapshot[3];
  // position = bodyCenter + (local - forward*distance); target = bodyCenter + local.
  const position = {
    x: center.x + (localX - look.forward.x * d),
    y: center.y + (localY - look.forward.y * d),
    z: center.z + (localZ - look.forward.z * d),
  };
  const target = {
    x: center.x + localX,
    y: center.y + localY,
    z: center.z + localZ,
  };
  if (![position, target].every((p) => AXES.every((k) => Number.isFinite(p[k])))) {
    throw new RangeError('Follow camera outside finite envelope');
  }
  return {
    position,
    target,
    forward: { ...look.forward },
    right: { ...look.right },
    up: { ...look.up },
  };
}
