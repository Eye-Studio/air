// Portable glass manipulation intent mapping for advanceVesselPose.
// World frame: +X right, +Y up, +Z back (toward viewer). Right-handed.
// Positive signs (active grab only):
//   ArrowRight / primary +dx -> -wz (tilt toward +X)
//   ArrowLeft  / primary -dx -> +wz
//   ArrowDown  / primary +dy → +ωx (tilt toward +Z)
//   ArrowUp    / primary -dy → -ωx
//   Shift+Up / negative wheel.dy → +vy (lift)
//   Shift+Down / positive wheel.dy → -vy (lower)
//   Alternate +dx → local +X translate; +dy → local +Z translate
// Mouse/wheel values are displacements; convert with finite positive dt.
// Key rates are frame-rate independent velocities (m/s, rad/s).

import { normalizeVesselQuaternion } from './vessel-motion.mjs';

const AXIS = Object.freeze(['x', 'y', 'z']);
const ZERO = Object.freeze({ x: 0, y: 0, z: 0 });
const IDENTITY = Object.freeze({ x: 0, y: 0, z: 0, w: 1 });
const HALF_PI = Math.PI / 2;

/** Frozen authored defaults. Override via options; merged result is frozen. */
export const VESSEL_CONTROL_DEFAULTS = Object.freeze({
  tiltRate: HALF_PI / 2,          // rad/s held arrow tilt
  liftRate: 0.2,                  // m/s Shift+Up/Down
  primaryTiltGain: 0.004,         // rad per primary pointer pixel
  alternateTranslateGain: 0.001,  // m per alternate pointer pixel
  wheelLiftGain: 0.002,           // m per wheel displacement unit
  maxLinearSpeed: 1.5,            // m/s vector magnitude cap
  maxAngularSpeed: HALF_PI,       // rad/s vector magnitude cap
});

function finiteNumber(value, name) {
  if (!Number.isFinite(value)) throw new TypeError(`${name} must be finite`);
  return value;
}

function positiveFinite(value, name) {
  const n = finiteNumber(value, name);
  if (!(n > 0)) throw new RangeError(`${name} must be positive and finite`);
  return n;
}

function nonnegativeFinite(value, name) {
  const n = finiteNumber(value, name);
  if (n < 0) throw new RangeError(`${name} must be nonnegative and finite`);
  return n;
}

function freezeVec(v) {
  return Object.freeze({ x: v.x, y: v.y, z: v.z });
}

function resolveOptions(options = {}) {
  const merged = { ...VESSEL_CONTROL_DEFAULTS, ...options };
  for (const key of Object.keys(VESSEL_CONTROL_DEFAULTS)) {
    positiveFinite(merged[key], key);
  }
  return Object.freeze(merged);
}

function quaternion(q) {
  const [x, y, z, w] = normalizeVesselQuaternion(q);
  return { x, y, z, w };
}

function rotate(q, v) {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + q.y * tz - q.z * ty,
    y: v.y + q.w * ty + q.z * tx - q.x * tz,
    z: v.z + q.w * tz + q.x * ty - q.y * tx,
  };
}

function clampMagnitude(v, maxSpeed) {
  const speed = Math.hypot(v.x, v.y, v.z);
  if (!(speed > maxSpeed) || speed === 0) return v;
  const scale = maxSpeed / speed;
  return { x: v.x * scale, y: v.y * scale, z: v.z * scale };
}

function readPointer(pointer, name) {
  if (pointer == null) return null;
  if (typeof pointer !== 'object') throw new TypeError(`${name} must be an object or null`);
  const dx = finiteNumber(pointer.dx ?? 0, `${name}.dx`);
  const dy = finiteNumber(pointer.dy ?? 0, `${name}.dy`);
  for (const flag of ['dragging', 'active']) {
    if (pointer[flag] != null && typeof pointer[flag] !== 'boolean') {
      throw new TypeError(`${name}.${flag} must be boolean`);
    }
  }
  if (pointer.buttons != null) nonnegativeFinite(pointer.buttons, `${name}.buttons`);
  // A supplied intent defaults to a drag; explicit false suppresses stale deltas.
  const dragging = pointer.dragging ?? pointer.active
    ?? (pointer.buttons == null ? true : Number(pointer.buttons) > 0);
  return { dx, dy, dragging };
}

function inactiveResult() {
  return Object.freeze({
    linearVelocity: ZERO,
    angularVelocity: ZERO,
    cameraConsumed: false,
    release: false,
    reset: false,
    active: false,
  });
}

function pausedResult(release, reset) {
  return Object.freeze({
    linearVelocity: ZERO,
    angularVelocity: ZERO,
    cameraConsumed: true,
    release: release === true,
    reset: reset === true,
    active: true,
  });
}

/**
 * Map platform-neutral grab input to vessel pose velocities.
 * Pure and deterministic. Does not advance poses or run a solver.
 *
 * @param {object} input
 * @param {boolean} input.active explicit grab mode
 * @param {number} input.dt seconds; 0 pauses (zero velocities, no pointer /dt)
 * @param {object} [input.keys] ArrowLeft/Right/Up/Down, Shift
 * @param {object|null} [input.primaryPointer] {dx,dy} tilt displacement
 * @param {object|null} [input.alternatePointer] {dx,dy} local X/Z translate
 * @param {object|null} [input.wheel] {dy} lift displacement
 * @param {boolean} [input.release]
 * @param {boolean} [input.reset]
 * @param {object} [input.orientation] vessel quaternion for local translate
 * @param {object} [options] overrides of VESSEL_CONTROL_DEFAULTS
 */
export function mapVesselControls(input = {}, options = {}) {
  if (input == null || typeof input !== 'object') {
    throw new TypeError('input must be an object');
  }
  const cfg = resolveOptions(options);
  const dt = nonnegativeFinite(input.dt ?? 0, 'dt');
  const active = input.active === true;

  if (!active) {
    // Inactive: ignore release/reset/pointer/keys; do not consume camera.
    return inactiveResult();
  }

  const primary = readPointer(input.primaryPointer, 'primaryPointer');
  const alternate = readPointer(input.alternatePointer, 'alternatePointer');

  if (input.wheel != null) {
    if (typeof input.wheel !== 'object') throw new TypeError('wheel must be an object or null');
    finiteNumber(input.wheel.dy ?? 0, 'wheel.dy');
  }

  const release = input.release === true;
  const reset = input.reset === true;

  // Paused: no NaNs, no displacement/dt, no pointer teleport.
  if (dt === 0) return pausedResult(release, reset);
  if (primary?.dragging && alternate?.dragging) {
    throw new RangeError('primary and alternate drags are mutually exclusive');
  }

  // Authored angular rate must keep CCD intervals <= π/2 for this dt.
  if (cfg.maxAngularSpeed * dt > HALF_PI) {
    throw new RangeError('dt exceeds CCD angular interval for maxAngularSpeed (limit π/2)');
  }

  const keys = input.keys && typeof input.keys === 'object' ? input.keys : {};
  const shift = keys.Shift === true || keys.shift === true
    || keys.ShiftLeft === true || keys.ShiftRight === true;

  let wx = 0;
  let wy = 0;
  let wz = 0;
  let vx = 0;
  let vy = 0;
  let vz = 0;

  if (!reset) {
    // Keyboard tilt: frame-rate independent rates. Shift remaps Up/Down to lift.
    if (keys.ArrowRight === true) wz -= cfg.tiltRate;
    if (keys.ArrowLeft === true) wz += cfg.tiltRate;
    if (shift) {
      if (keys.ArrowUp === true) vy += cfg.liftRate;
      if (keys.ArrowDown === true) vy -= cfg.liftRate;
    } else {
      if (keys.ArrowDown === true) wx += cfg.tiltRate;
      if (keys.ArrowUp === true) wx -= cfg.tiltRate;
    }

    // Primary pointer displacement → tilt velocity via /dt.
    if (primary?.dragging && (primary.dx !== 0 || primary.dy !== 0)) {
      wz -= (primary.dx * cfg.primaryTiltGain) / dt;
      wx += (primary.dy * cfg.primaryTiltGain) / dt;
    }

    // Alternate pointer displacement → local X/Z translation → world.
    if (alternate?.dragging && (alternate.dx !== 0 || alternate.dy !== 0)) {
      const local = {
        x: (alternate.dx * cfg.alternateTranslateGain) / dt,
        y: 0,
        z: (alternate.dy * cfg.alternateTranslateGain) / dt,
      };
      const world = rotate(quaternion(input.orientation ?? IDENTITY), local);
      vx += world.x;
      vy += world.y;
      vz += world.z;
    }

    // Wheel displacement → world lift.
    if (input.wheel != null) {
      const wheelDy = input.wheel.dy ?? 0;
      if (wheelDy !== 0) vy += (-wheelDy * cfg.wheelLiftGain) / dt;
    }
  }

  let linear = clampMagnitude({ x: vx, y: vy, z: vz }, cfg.maxLinearSpeed);
  let angular = clampMagnitude({ x: wx, y: wy, z: wz }, cfg.maxAngularSpeed);

  // Safety: keep |ω|·dt ≤ π/2 even if options were customised oddly mid-merge.
  const angSpeed = Math.hypot(angular.x, angular.y, angular.z);
  const ccdLimit = HALF_PI / dt;
  if (angSpeed > ccdLimit) angular = clampMagnitude(angular, ccdLimit);

  for (const k of AXIS) {
    if (!Number.isFinite(linear[k]) || !Number.isFinite(angular[k])) {
      throw new RangeError('control mapping produced non-finite velocity');
    }
  }

  return Object.freeze({
    linearVelocity: freezeVec(linear),
    angularVelocity: freezeVec(angular),
    cameraConsumed: true,
    release,
    reset,
    active: true,
  });
}
