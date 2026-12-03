/** Shared floor tangential dissipation admission for liquid-frame.wgsl (default off). */
export const FLOOR_WALL_DRAG_AUTHORED_PER_S = 12;
export const FLOOR_WALL_DRAG_MAX_PER_S = 64;
export const FLOOR_WALL_DRAG_ANCHOR = 'const LIQUID_FLOOR_WALL_DRAG_PER_S: f32 = 0.0;';

export function validateFloorWallDragRate(rate) {
  const value = Math.fround(rate ?? 0);
  if (!Number.isFinite(value) || value < 0) throw new RangeError('floor wall drag rate must be finite nonnegative');
  if (value > FLOOR_WALL_DRAG_MAX_PER_S) throw new RangeError('floor wall drag rate exceeds authored bound');
  return value;
}

/**
 * Browser admission for dense Glass (`sparseSurface` false): omitted query admits authored rate;
 * `glassFloorWallDrag=0` diagnostic opt-out; `=1` explicit on. Sparse Glass: omitted stays 0; `=1` opts in.
 * Other non-empty query values keep 0 (WGSL anchor unchanged).
 */
export function resolveFloorWallDragAdmission(searchParams, { sparseSurface = false } = {}) {
  const raw = searchParams?.get('glassFloorWallDrag');
  if (raw === '0') return validateFloorWallDragRate(0);
  if (raw === '1') return validateFloorWallDragRate(FLOOR_WALL_DRAG_AUTHORED_PER_S);
  if (raw != null && raw !== '') return validateFloorWallDragRate(0);
  if (sparseSurface) return validateFloorWallDragRate(0);
  return validateFloorWallDragRate(FLOOR_WALL_DRAG_AUTHORED_PER_S);
}

/** Patch the shared frame WGSL once; identity when rate is 0. */
export function applyFloorWallDragFrameSource(frameSource, rate) {
  if (typeof frameSource !== 'string' || !frameSource.trim()) throw new TypeError('frame WGSL required');
  const value = validateFloorWallDragRate(rate);
  if (value === 0) return frameSource;
  if (frameSource.split(FLOOR_WALL_DRAG_ANCHOR).length !== 2) throw new Error('floor wall drag anchor changed');
  return frameSource.replace(FLOOR_WALL_DRAG_ANCHOR, `const LIQUID_FLOOR_WALL_DRAG_PER_S: f32 = ${value};`);
}

function floorDragSegmentVelocity(normalPart, tangential, dragT, damp) {
  const scale = 1 - dragT * damp;
  return normalPart.map((n, i) => n + tangential[i] * scale);
}

function floorDragAdmissible(candidate, floorN, wallActive, bottomActive, wallNormal, bottomNormal,
  wallVelocity, bottomVelocity, velTol) {
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  if (dot3(candidate, floorN) < -velTol) return false;
  if (wallActive && dot3(sub3(candidate, wallVelocity), wallNormal) < -velTol) return false;
  if (bottomActive && dot3(sub3(candidate, bottomVelocity), bottomNormal) < -velTol) return false;
  return true;
}

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Full-damp reference (pre-segment gate): fails frame when glass constraints reject proposed damp. */
export function applyFloorWallDragLegacyFail({
  position, velocity, dt, tolerance = 1e-6, radius = 0.001,
  floorEnabled = true, floorHeight = 0, floorClearance = 0, rate = 0,
  wallActive = false, bottomActive = false,
  wallNormal = [1, 0, 0], bottomNormal = [0, 1, 0],
  wallVelocity = [0, 0, 0], bottomVelocity = [0, 0, 0],
} = {}) {
  const vec = [velocity.x, velocity.y, velocity.z];
  if (!(dt > 0) || !(rate > 0) || !floorEnabled) return { ok: true, velocity: { ...velocity } };
  if (Math.abs(floorClearance) > tolerance * 8) return { ok: true, velocity: { ...velocity } };
  const floorN = [0, 1, 0];
  const damp = Math.min(1, rate * dt);
  const vn = dot3(vec, floorN);
  const normalPart = floorN.map(n => n * vn);
  const tangential = sub3(vec, normalPart);
  const finalArr = floorDragSegmentVelocity(normalPart, tangential, 1, damp);
  const velTol = 1.1920928955078125e-7 * 8 * Math.max(1, Math.hypot(...finalArr));
  if (!floorDragAdmissible(finalArr, floorN, wallActive, bottomActive, wallNormal, bottomNormal,
    wallVelocity, bottomVelocity, velTol)) return { ok: false, velocity };
  if (position.y - floorHeight - radius < -tolerance) return { ok: false, velocity };
  return { ok: true, velocity: { x: finalArr[0], y: finalArr[1], z: finalArr[2] } };
}

/** CPU mirror of liquidFrameApplyAdmissibleFloorWallDrag for negative controls. */
export function applyFloorWallDragReference({
  position, velocity, dt, tolerance = 1e-6, radius = 0.001,
  floorEnabled = true, floorHeight = 0, floorClearance = 0, rate = 0,
  wallActive = false, bottomActive = false,
  wallNormal = [1, 0, 0], bottomNormal = [0, 1, 0],
  wallVelocity = [0, 0, 0], bottomVelocity = [0, 0, 0],
} = {}) {
  const vec = [velocity.x, velocity.y, velocity.z];
  if (!(dt > 0) || !(rate > 0) || !floorEnabled) return { ok: true, velocity: { ...velocity } };
  if (Math.abs(floorClearance) > tolerance * 8) return { ok: true, velocity: { ...velocity } };
  if (position.y - floorHeight - radius < -tolerance) return { ok: false, velocity };
  const floorN = [0, 1, 0];
  const damp = Math.min(1, rate * dt);
  const vn = dot3(vec, floorN);
  const normalPart = floorN.map(n => n * vn);
  const tangential = sub3(vec, normalPart);
  const fullyDamped = floorDragSegmentVelocity(normalPart, tangential, 1, damp);
  const velTol = 1.1920928955078125e-7 * 8 * Math.max(1, Math.hypot(...vec),
    Math.hypot(...fullyDamped), Math.hypot(...wallVelocity), Math.hypot(...bottomVelocity));
  let dragT = 0;
  if (floorDragAdmissible(fullyDamped, floorN, wallActive, bottomActive, wallNormal, bottomNormal,
    wallVelocity, bottomVelocity, velTol)) {
    dragT = 1;
  } else if (damp > 0) {
    let lo = 0;
    let hi = 1;
    for (let iter = 0; iter < 12; iter++) {
      const mid = (lo + hi) * 0.5;
      const candidate = floorDragSegmentVelocity(normalPart, tangential, mid, damp);
      if (floorDragAdmissible(candidate, floorN, wallActive, bottomActive, wallNormal, bottomNormal,
        wallVelocity, bottomVelocity, velTol)) {
        dragT = mid;
        lo = mid;
      } else hi = mid;
    }
  }
  const finalArr = floorDragSegmentVelocity(normalPart, tangential, dragT, damp);
  if (!floorDragAdmissible(finalArr, floorN, wallActive, bottomActive, wallNormal, bottomNormal,
    wallVelocity, bottomVelocity, velTol)) return { ok: true, velocity: { ...velocity } };
  return { ok: true, velocity: { x: finalArr[0], y: finalArr[1], z: finalArr[2] }, dragT };
}