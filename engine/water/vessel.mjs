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
  if (!Number.isFinite(n) || n < 1e-12) throw new RangeError('orientation norm must be finite and nonzero');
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
// Produce solver-local coordinates without adding a small point to a huge
// global anchor first. The same transform seeds particles on every host.
export function fromVesselLocal(vessel, localPoint, origin = zero()) {
  const p = vector(localPoint, 'local point');
  const o = vector(origin, 'origin');
  const c = vector(vessel.pose.position, 'vessel position');
  const rotated = rotate(quaternion(vessel.pose.orientation), p);
  return vector({ x: c.x - o.x + rotated.x, y: c.y - o.y + rotated.y,
    z: c.z - o.z + rotated.z }, 'solver point');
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
export function queryVesselBoundary(vessel, worldPoint, feature = 'nearest') {
  if (!['nearest', 'wall', 'bottom'].includes(feature)) throw new RangeError('unknown glass feature');
  const p = toVesselLocal(vessel, worldPoint);
  const r = Math.hypot(p.x, p.z);
  const wall = rectangleDistance(r, p.y, vessel.innerRadius, vessel.outerRadius,
    vessel.bottomThickness, vessel.height);
  const bottomDr = r - vessel.outerRadius;
  const bottomDy = Math.abs(p.y - vessel.bottomThickness * 0.5) - vessel.bottomThickness * 0.5;
  const bottom = Math.hypot(Math.max(bottomDr, 0), Math.max(bottomDy, 0))
    + Math.min(Math.max(bottomDr, bottomDy), 0);
  // Select one nearest real feature at ties; differentiating min(wall,bottom)
  // would blend normals and invent a contact point in the fluid-filled corner.
  const wallSelected = feature === 'wall' || (feature === 'nearest' && wall <= bottom);
  const radialOffset = r - (vessel.innerRadius + vessel.outerRadius) * 0.5;
  const verticalOffset = p.y - (wallSelected
    ? (vessel.bottomThickness + vessel.height) * 0.5 : vessel.bottomThickness * 0.5);
  const dr = wallSelected
    ? Math.abs(radialOffset) - (vessel.outerRadius - vessel.innerRadius) * 0.5 : bottomDr;
  const dy = wallSelected
    ? Math.abs(verticalOffset) - (vessel.height - vessel.bottomThickness) * 0.5 : bottomDy;
  const radialSign = wallSelected ? (radialOffset < 0 ? -1 : 1) : 1;
  const verticalSign = verticalOffset < 0 ? -1 : 1;
  const outsideLength = Math.hypot(Math.max(dr, 0), Math.max(dy, 0));
  let nr, ny;
  if (outsideLength > 0) {
    nr = radialSign * Math.max(dr, 0) / outsideLength;
    ny = verticalSign * Math.max(dy, 0) / outsideLength;
  } else {
    nr = dr > dy ? radialSign : 0;
    ny = dr > dy ? 0 : verticalSign;
  }
  const normal = rotate(vessel.pose.orientation,
    { x: nr * (r > 0 ? p.x / r : 1), y: ny, z: nr * (r > 0 ? p.z / r : 0) });
  const distance = wallSelected ? wall : bottom;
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
