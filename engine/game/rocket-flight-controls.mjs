/**
 * Pure rocket attitude + throttle control (no orbit integrator, no DOM).
 * Body-rate pitch about body right and yaw about body up (not planetary radial),
 * applied via Rodrigues so arbitrary attitudes including horizontal/down stay
 * free of Euler singularities. Does not touch translation.
 */

export const ROCKET_CONTROL_DEFAULTS = Object.freeze({
  maxAngularSpeed: 0.25, // rad/s vector magnitude after diagonal normalization
  orthonormalTolerance: 1e-5,
});

const AXIS = Object.freeze(['x', 'y', 'z']);

function finiteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return value;
}

function freezeVec(v) {
  return Object.freeze({ x: v.x, y: v.y, z: v.z });
}

function copyVec(v, name) {
  if (v == null || typeof v !== 'object') {
    throw new TypeError(`${name} must be a vector object`);
  }
  return {
    x: finiteNumber(v.x, `${name}.x`),
    y: finiteNumber(v.y, `${name}.y`),
    z: finiteNumber(v.z, `${name}.z`),
  };
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function length(v) {
  return Math.hypot(v.x, v.y, v.z);
}

function normalize(v, name) {
  const len = length(v);
  if (!(len > 0) || !Number.isFinite(len)) {
    throw new RangeError(`${name} must be finite and nonzero`);
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function scale(v, s) {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function near(a, b, tol) {
  return Math.abs(a - b) <= tol;
}

/**
 * Rotate v about unit axis k by angle (Rodrigues). Identity when angle ~ 0.
 */
function rodrigues(v, k, angle) {
  if (!(Math.abs(angle) > 0) || !Number.isFinite(angle)) {
    return { x: v.x, y: v.y, z: v.z };
  }
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const parallel = scale(k, dot(k, v));
  const crossed = cross(k, v);
  return add(add(scale(v, c), scale(crossed, s)), scale(parallel, 1 - c));
}

function readUnitAxis(source, name) {
  return normalize(copyVec(source, name), name);
}

function assertOrthonormalBasis(forward, right, up, tol) {
  if (!near(dot(forward, right), 0, tol)
    || !near(dot(forward, up), 0, tol)
    || !near(dot(right, up), 0, tol)) {
    throw new RangeError('rocket orientation axes must be orthonormal');
  }
  if (!near(length(forward), 1, tol)
    || !near(length(right), 1, tol)
    || !near(length(up), 1, tol)) {
    throw new RangeError('rocket orientation axes must be unit length');
  }
  // Right-handed (forward,right,up) axis order: up = forward × right.
  const expectedUp = cross(forward, right);
  if (!near(dot(up, expectedUp), 1, tol * 10)) {
    throw new RangeError('rocket orientation must be right-handed (up = forward × right)');
  }
}

function reorthonormalize(forward, right) {
  const f = normalize(forward, 'forward');
  // Project right off forward, then rebuild up for a stable right-handed triad.
  let r = sub(right, scale(f, dot(right, f)));
  r = normalize(r, 'right');
  const u = normalize(cross(f, r), 'up');
  // One more cross keeps right exactly orthogonal after up rebuild.
  r = normalize(cross(u, f), 'right');
  return { forward: f, right: r, up: u };
}

function resolveOptions(options) {
  const merged = {
    maxAngularSpeed: ROCKET_CONTROL_DEFAULTS.maxAngularSpeed,
    orthonormalTolerance: ROCKET_CONTROL_DEFAULTS.orthonormalTolerance,
    ...(options && typeof options === 'object' ? options : {}),
  };
  const maxAngularSpeed = finiteNumber(merged.maxAngularSpeed, 'maxAngularSpeed');
  if (!(maxAngularSpeed > 0 && maxAngularSpeed <= Math.PI)) {
    throw new RangeError('maxAngularSpeed must be in (0, pi] radians/s');
  }
  const orthonormalTolerance = finiteNumber(
    merged.orthonormalTolerance,
    'orthonormalTolerance',
  );
  if (!(orthonormalTolerance > 0 && orthonormalTolerance <= 1e-3)) {
    throw new RangeError('orthonormalTolerance must be in (0, 0.001]');
  }
  return Object.freeze({ maxAngularSpeed, orthonormalTolerance });
}

function clampUnitInterval(value, name) {
  const n = finiteNumber(value, name);
  if (n < -1 || n > 1) {
    throw new RangeError(`${name} must be in [-1, 1]`);
  }
  return n;
}

function clampThrottle(value) {
  const n = finiteNumber(value, 'throttle');
  if (n < 0 || n > 1) {
    throw new RangeError('throttle must be in [0, 1]');
  }
  return n;
}

function optionalPassthrough(previous, key) {
  if (!Object.prototype.hasOwnProperty.call(previous, key)) return undefined;
  const value = previous[key];
  if (value == null || typeof value !== 'object') {
    throw new TypeError(`${key} must be a vector object when provided`);
  }
  return freezeVec(copyVec(value, key));
}

/**
 * Advance rocket attitude from body-rate pitch/yaw commands and set throttle.
 *
 * @param {object} previous prior owned orientation {forward,right,up}; optional
 *   position/velocity are copied unchanged (never integrated here)
 * @param {{pitch:number,yaw:number,throttle:number}} controls pitch/yaw in [-1,1],
 *   throttle in [0,1]
 * @param {number} dt seconds in [0,1]
 * @param {object} [options] maxAngularSpeed (default 0.25 rad/s)
 * @returns {object} independently owned control result
 */
export function stepRocketControls(previous, controls, dt, options = {}) {
  if (previous == null || typeof previous !== 'object') {
    throw new TypeError('previous must be an object');
  }
  if (controls == null || typeof controls !== 'object') {
    throw new TypeError('controls must be an object');
  }

  const cfg = resolveOptions(options);
  const step = finiteNumber(dt, 'dt');
  if (step < 0 || step > 1) {
    throw new RangeError('dt must be in [0, 1]');
  }

  let pitch = clampUnitInterval(controls.pitch, 'pitch');
  let yaw = clampUnitInterval(controls.yaw, 'yaw');
  const throttle = clampThrottle(controls.throttle);

  const forwardIn = readUnitAxis(previous.forward, 'forward');
  const rightIn = readUnitAxis(previous.right, 'right');
  const upIn = readUnitAxis(previous.up, 'up');
  assertOrthonormalBasis(forwardIn, rightIn, upIn, cfg.orthonormalTolerance);

  // Diagonal stick normalization: full pitch+yaw is not faster than a single axis.
  const stick = Math.hypot(pitch, yaw);
  if (stick > 1) {
    pitch /= stick;
    yaw /= stick;
  }

  const position = optionalPassthrough(previous, 'position');
  const velocity = optionalPassthrough(previous, 'velocity');

  let forward = forwardIn;
  let right = rightIn;
  let up = upIn;
  let angularSpeed = 0;

  if (step > 0 && (pitch !== 0 || yaw !== 0)) {
    // Angular velocity lies in the body right/up plane, never about forward.
    const omega = add(
      scale(rightIn, pitch * cfg.maxAngularSpeed),
      scale(upIn, yaw * cfg.maxAngularSpeed),
    );
    angularSpeed = length(omega);
    if (angularSpeed > 0) {
      const axis = scale(omega, 1 / angularSpeed);
      const angle = angularSpeed * step;
      forward = rodrigues(forwardIn, axis, angle);
      right = rodrigues(rightIn, axis, angle);
      up = rodrigues(upIn, axis, angle);
      ({ forward, right, up } = reorthonormalize(forward, right));
    }
  }

  for (const v of [forward, right, up]) {
    for (const k of AXIS) {
      if (!Number.isFinite(v[k])) {
        throw new RangeError('rocket control produced a non-finite orientation');
      }
    }
  }

  const result = {
    forward: freezeVec(forward),
    right: freezeVec(right),
    up: freezeVec(up),
    direction: freezeVec(forward),
    throttle,
    angularSpeed,
    maxAngularSpeed: cfg.maxAngularSpeed,
  };
  if (position) result.position = position;
  if (velocity) result.velocity = velocity;
  return Object.freeze(result);
}
