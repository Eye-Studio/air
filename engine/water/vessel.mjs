// CPU reference for portable moving-boundary data. Distances are in meters.
const vector = (v, name) => {
  if (!v || !['x', 'y', 'z'].every(k => Number.isFinite(v[k]))) {
    throw new TypeError(`${name} must be a finite vector`);
  }
  return { x: v.x, y: v.y, z: v.z };
};
function quaternion(q) {
  if (!q || !['x', 'y', 'z', 'w'].every(k => Number.isFinite(q[k]))) {
    throw new TypeError('orientation must be a finite quaternion');
  }
  const n = Math.hypot(q.x, q.y, q.z, q.w);
  if (n < 1e-12) throw new RangeError('orientation cannot be zero');
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}
function multiply(a, b) {
  return {
    x: a.w*b.x + a.x*b.w + a.y*b.z - a.z*b.y,
    y: a.w*b.y - a.x*b.z + a.y*b.w + a.z*b.x,
    z: a.w*b.z + a.x*b.y - a.y*b.x + a.z*b.w,
    w: a.w*b.w - a.x*b.x - a.y*b.y - a.z*b.z,
  };
}
function rotate(q, v) {
  const tx = 2*(q.y*v.z - q.z*v.y);
  const ty = 2*(q.z*v.x - q.x*v.z);
  const tz = 2*(q.x*v.y - q.y*v.x);
  return { x: v.x + q.w*tx + q.y*tz - q.z*ty,
    y: v.y + q.w*ty + q.z*tx - q.x*tz,
    z: v.z + q.w*tz + q.x*ty - q.y*tx };
}
function pose(value) {
  return { position: vector(value.position, 'position'), orientation: quaternion(value.orientation) };
}
const zero = () => ({ x: 0, y: 0, z: 0 });

export function createGlassVessel({ innerRadius = 0.04, height = 0.12,
  wallThickness = 0.003, bottomThickness = 0.004,
  position = zero(), orientation = { x: 0, y: 0, z: 0, w: 1 } } = {}) {
  for (const [name, n] of Object.entries({ innerRadius, height, wallThickness, bottomThickness })) {
    if (!Number.isFinite(n) || n <= 0) throw new RangeError(`${name} must be positive and finite`);
  }
  if (bottomThickness >= height) throw new RangeError('bottom must leave a cavity');
  const outerRadius = innerRadius + wallThickness;
  const capacityM3 = Math.PI * innerRadius**2 * (height - bottomThickness);
  if (!Number.isFinite(outerRadius) || outerRadius <= innerRadius
    || !Number.isFinite(capacityM3) || capacityM3 <= 0) {
    throw new RangeError('vessel dimensions exceed representable geometry');
  }
  const current = pose({ position, orientation });
  return { kind: 'hollow-cylinder', innerRadius, outerRadius,
    height, bottomThickness, pose: current, previousPose: pose(current),
    linearVelocity: zero(), angularVelocity: zero(),
    capacityM3 };
}

// A signed rectangle distance in the radius/height meridian. Revolving it
// produces finite annular walls; union with the bottom leaves the mouth open.
function rectangleDistance(r, y, r0, r1, y0, y1) {
  const dr = Math.abs(r - (r0+r1)*0.5) - (r1-r0)*0.5;
  const dy = Math.abs(y - (y0+y1)*0.5) - (y1-y0)*0.5;
  return Math.hypot(Math.max(dr, 0), Math.max(dy, 0)) + Math.min(Math.max(dr, dy), 0);
}
function localDistance(vessel, p) {
  const r = Math.hypot(p.x, p.z);
  const wall = rectangleDistance(r, p.y, vessel.innerRadius, vessel.outerRadius,
    vessel.bottomThickness, vessel.height);
  // A capped disk, not an annulus: the axis is inside the solid bottom.
  const dr = r - vessel.outerRadius;
  const dy = Math.abs(p.y - vessel.bottomThickness*0.5) - vessel.bottomThickness*0.5;
  const bottom = Math.hypot(Math.max(dr, 0), Math.max(dy, 0)) + Math.min(Math.max(dr, dy), 0);
  return Math.min(wall, bottom);
}
export function toVesselLocal(vessel, worldPoint) {
  const p = vector(worldPoint, 'point');
  const c = vessel.pose.position;
  const q = vessel.pose.orientation;
  // Subtract in double precision before rotating local-meter coordinates.
  return rotate({ x: -q.x, y: -q.y, z: -q.z, w: q.w },
    { x: p.x-c.x, y: p.y-c.y, z: p.z-c.z });
}
export function vesselSignedDistance(vessel, worldPoint) {
  return localDistance(vessel, toVesselLocal(vessel, worldPoint));
}
export function vesselBoundaryVelocity(vessel, worldPoint) {
  const p = vector(worldPoint, 'point');
  const c = vessel.pose.position;
  const r = { x: p.x-c.x, y: p.y-c.y, z: p.z-c.z };
  const w = vessel.angularVelocity;
  const v = vessel.linearVelocity;
  return { x: v.x + w.y*r.z - w.z*r.y,
    y: v.y + w.z*r.x - w.x*r.z, z: v.z + w.x*r.y - w.y*r.x };
}
export function queryVesselBoundary(vessel, worldPoint) {
  const p = toVesselLocal(vessel, worldPoint);
  const e = 1e-6;
  const grad = {};
  for (const k of ['x', 'y', 'z']) {
    grad[k] = localDistance(vessel, { ...p, [k]: p[k]+e })
      - localDistance(vessel, { ...p, [k]: p[k]-e });
  }
  const n = Math.hypot(grad.x, grad.y, grad.z);
  if (n < 1e-12) throw new RangeError('boundary normal undefined on medial axis');
  const normal = rotate(vessel.pose.orientation,
    { x: grad.x/n, y: grad.y/n, z: grad.z/n });
  const distance = localDistance(vessel, p);
  const surfacePoint = { x: worldPoint.x-normal.x*distance,
    y: worldPoint.y-normal.y*distance, z: worldPoint.z-normal.z*distance };
  return { distance, normal, surfacePoint,
    velocity: vesselBoundaryVelocity(vessel, surfacePoint) };
}

export function advanceVesselPose(vessel, { linearVelocity = zero(), angularVelocity = zero() }, dt) {
  if (!Number.isFinite(dt) || dt < 0) throw new RangeError('dt must be finite and nonnegative');
  const linear = vector(linearVelocity, 'linearVelocity');
  const angular = vector(angularVelocity, 'angularVelocity');
  if (dt === 0) return vessel;
  const previous = pose(vessel.pose);
  const speed = Math.hypot(angular.x, angular.y, angular.z);
  const half = speed*dt*0.5;
  if (!Number.isFinite(half)) throw new RangeError('rotation overflow');
  const s = speed > 0 ? Math.sin(half)/speed : 0;
  const orientation = quaternion(multiply(
    { x: angular.x*s, y: angular.y*s, z: angular.z*s, w: Math.cos(half) },
    previous.orientation));
  const position = vector({ x: previous.position.x+linear.x*dt,
    y: previous.position.y+linear.y*dt, z: previous.position.z+linear.z*dt }, 'updated position');
  vessel.previousPose = previous;
  vessel.pose = { position, orientation };
  vessel.linearVelocity = linear;
  vessel.angularVelocity = angular;
  return vessel;
}
