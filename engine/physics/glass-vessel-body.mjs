/** Dynamic hollow-glass Jolt WASM body authoring (bottom-origin compound). */

const POSE_LIMIT_M = 4096;
const MIN_SEGMENTS = 16;
const MAX_SEGMENTS = 128;
const QUAT_NORM_EPS = 1e-5;
const DEFAULT_SEGMENTS = 64;
const DEFAULT_DENSITY = 2500;
const MIN_CONVEX_RADIUS = 1e-5;

function requirePositiveU32(value, name) {
  if (!Number.isInteger(value) || value < 1 || value > 0xffffffff) {
    throw new RangeError(`glass vessel body ${name}`);
  }
}

function requireNonNegativeLayer(value, name) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
    throw new RangeError(`glass vessel body ${name}`);
  }
}

function requireFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`glass vessel body ${name}`);
  }
}

function requirePositiveFinite(value, name) {
  requireFinite(value, name);
  if (!(value > 0)) throw new RangeError(`glass vessel body ${name}`);
}

function readVec3(v, name) {
  if (!v || typeof v !== 'object') throw new TypeError(`glass vessel body ${name}`);
  requireFinite(v.x, `${name}.x`);
  requireFinite(v.y, `${name}.y`);
  requireFinite(v.z, `${name}.z`);
  if (Math.abs(v.x) > POSE_LIMIT_M || Math.abs(v.y) > POSE_LIMIT_M || Math.abs(v.z) > POSE_LIMIT_M) {
    throw new RangeError(`glass vessel body ${name} exceeds ${POSE_LIMIT_M}m`);
  }
  return { x: v.x, y: v.y, z: v.z };
}

function readUnitQuaternion(q) {
  if (!q || typeof q !== 'object') throw new TypeError('glass vessel body orientation');
  requireFinite(q.x, 'orientation.x');
  requireFinite(q.y, 'orientation.y');
  requireFinite(q.z, 'orientation.z');
  requireFinite(q.w, 'orientation.w');
  const n = Math.hypot(q.x, q.y, q.z, q.w);
  if (!Number.isFinite(n) || n < 1e-12) {
    throw new RangeError('glass vessel body orientation norm');
  }
  // Require near-unit input; unit quaternion ⇒ proper SO(3) (right-handed).
  if (Math.abs(n - 1) > QUAT_NORM_EPS) {
    throw new RangeError('glass vessel body orientation not normalized RH');
  }
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}

function assertBetweenSteps(isStepping) {
  if (typeof isStepping !== 'function') {
    throw new TypeError('glass vessel body isStepping');
  }
  if (isStepping() !== false) {
    throw new Error('glass vessel body requires isStepping() === false');
  }
}

function destroyQuiet(Jolt, obj) {
  if (!obj) return;
  try { Jolt.destroy(obj); } catch (_) { /* best-effort wrapper teardown */ }
}

function validateVessel(vessel) {
  if (!vessel || typeof vessel !== 'object') {
    throw new TypeError('glass vessel body vessel');
  }
  if (vessel.kind !== 'hollow-cylinder') {
    throw new RangeError('glass vessel body vessel kind');
  }
  requirePositiveFinite(vessel.innerRadius, 'innerRadius');
  requirePositiveFinite(vessel.outerRadius, 'outerRadius');
  requirePositiveFinite(vessel.height, 'height');
  requirePositiveFinite(vessel.bottomThickness, 'bottomThickness');
  if (!(vessel.outerRadius > vessel.innerRadius)) {
    throw new RangeError('glass vessel body wall thickness');
  }
  if (!(vessel.bottomThickness < vessel.height)) {
    throw new RangeError('glass vessel body cavity');
  }
  if (![vessel.innerRadius, vessel.outerRadius, vessel.height, vessel.bottomThickness]
    .every(v => Math.fround(v) > 0 && Number.isFinite(Math.fround(v)))
    || !(Math.fround(vessel.outerRadius) > Math.fround(vessel.innerRadius))
    || !(Math.fround(vessel.height) > Math.fround(vessel.bottomThickness))) {
    throw RangeError('glass vessel body geometry collapses in f32');
  }
  for (const name of ['innerRadius', 'outerRadius', 'height', 'bottomThickness']) {
    if (vessel[name] > POSE_LIMIT_M) {
      throw new RangeError(`glass vessel body ${name} exceeds ${POSE_LIMIT_M}m`);
    }
  }
  const wallThickness = vessel.outerRadius - vessel.innerRadius;
  if (!(wallThickness > 0) || !Number.isFinite(wallThickness)) {
    throw new RangeError('glass vessel body wall thickness overflow');
  }
  if (!vessel.pose || typeof vessel.pose !== 'object') {
    throw new TypeError('glass vessel body pose');
  }
  const position = readVec3(vessel.pose.position, 'position');
  const orientation = readUnitQuaternion(vessel.pose.orientation);
  return { wallThickness, position, orientation };
}

function facetedVolumes(vessel, segments) {
  const dTheta = (2 * Math.PI) / segments;
  const sinD = Math.sin(dTheta);
  const wallHeight = vessel.height - vessel.bottomThickness;
  const wallSector = 0.5 * (vessel.outerRadius ** 2 - vessel.innerRadius ** 2) * sinD * wallHeight;
  const bottom = Math.PI * vessel.outerRadius ** 2 * vessel.bottomThickness;
  const wall = wallSector * segments;
  const facetedVolumeM3 = bottom + wall;
  const analyticVolumeM3 = bottom
    + Math.PI * (vessel.outerRadius ** 2 - vessel.innerRadius ** 2) * wallHeight;
  if (![facetedVolumeM3, analyticVolumeM3, wallSector, bottom].every(Number.isFinite)
    || !(facetedVolumeM3 > 0) || !(analyticVolumeM3 > 0)) {
    throw new RangeError('glass vessel body volume overflow');
  }
  return { wallHeight, facetedVolumeM3, analyticVolumeM3, bottomVolumeM3: bottom, wallVolumeM3: wall };
}

function localBounds(vessel) {
  const r = vessel.outerRadius;
  return Object.freeze({
    min: Object.freeze({ x: -r, y: 0, z: -r }),
    max: Object.freeze({ x: r, y: vessel.height, z: r }),
  });
}

function pushPoints(Jolt, hullSettings, points) {
  const arr = hullSettings.mPoints;
  arr.reserve(points.length);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const v = new Jolt.Vec3(p[0], p[1], p[2]);
    try {
      arr.push_back(v);
    } finally {
      Jolt.destroy(v);
    }
  }
}

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function readJoltVec3(v) {
  return { x: v.GetX(), y: v.GetY(), z: v.GetZ() };
}

function readJoltQuat(q) {
  return { x: q.GetX(), y: q.GetY(), z: q.GetZ(), w: q.GetW() };
}

/**
 * Author a dynamic hollow glass vessel in an existing Jolt WASM world.
 * Caller owns the world. Body ops require synchronous isStepping() === false.
 */
export function createGlassVesselBody({
  Jolt,
  bodyInterface,
  vessel,
  objectLayer,
  isStepping,
  segments = DEFAULT_SEGMENTS,
  densityKgM3 = DEFAULT_DENSITY,
  bodyGeneration = 1,
} = {}) {
  if (!Jolt || typeof Jolt !== 'object') throw new TypeError('glass vessel body Jolt');
  if (!bodyInterface || typeof bodyInterface.CreateBody !== 'function') {
    throw new TypeError('glass vessel body bodyInterface');
  }
  assertBetweenSteps(isStepping);
  requireNonNegativeLayer(objectLayer, 'objectLayer');
  requirePositiveU32(bodyGeneration, 'bodyGeneration');
  if (!Number.isInteger(segments) || segments < MIN_SEGMENTS || segments > MAX_SEGMENTS) {
    throw new RangeError(`glass vessel body segments ${MIN_SEGMENTS}..${MAX_SEGMENTS}`);
  }
  requirePositiveFinite(densityKgM3, 'densityKgM3');

  const { wallThickness, position, orientation } = validateVessel(vessel);
  const volumes = facetedVolumes(vessel, segments);
  const massKg = volumes.facetedVolumeM3 * densityKgM3;
  if (!Number.isFinite(massKg) || !(massKg > 0)
    || !Number.isFinite(Math.fround(densityKgM3)) || !(Math.fround(densityKgM3) > 0)
    || !Number.isFinite(Math.fround(massKg)) || !(Math.fround(massKg) > 0)
    || !Number.isFinite(Math.fround(1 / massKg)) || !(Math.fround(1 / massKg) > 0)) {
    throw new RangeError('glass vessel body mass overflow');
  }

  const convexRadius = Math.min(
    Math.max(wallThickness * 0.05, MIN_CONVEX_RADIUS),
    wallThickness * 0.25,
  );
  if (!Number.isFinite(convexRadius) || !(convexRadius > 0)) {
    throw new RangeError('glass vessel body convex radius');
  }

  const geometry = Object.freeze({
    kind: 'hollow-cylinder-compound',
    segments,
    densityKgM3,
    innerRadius: vessel.innerRadius,
    outerRadius: vessel.outerRadius,
    height: vessel.height,
    bottomThickness: vessel.bottomThickness,
    wallThickness,
    wallHeight: volumes.wallHeight,
    childCount: segments + 1,
    verticesPerWallSector: 8,
    bottomShape: 'cylinder',
    openTop: true,
    cavity: true,
    analyticVolumeM3: volumes.analyticVolumeM3,
    facetedVolumeM3: volumes.facetedVolumeM3,
    massKg,
    convexRadius,
    maxRadialDeviationM: vessel.outerRadius * (1 - Math.cos(Math.PI / segments)),
    localBounds: localBounds(vessel),
  });

  let compound = null;
  let compoundAlive = true;
  let pendingHull = null;
  let pendingCylinder = null;
  let identityQuat = null;
  let result = null;
  let bodySettings = null;
  let bodyPos = null;
  let bodyRot = null;
  let body = null;
  let bodyId = null;
  let bodyAdded = false;

  try {
    compound = new Jolt.StaticCompoundShapeSettings();
    identityQuat = new Jolt.Quat(0, 0, 0, 1);

    const halfBottom = vessel.bottomThickness * 0.5;
    pendingCylinder = new Jolt.CylinderShapeSettings(halfBottom, vessel.outerRadius);
    pendingCylinder.mDensity = densityKgM3;
    const cylOrigin = new Jolt.Vec3(0, halfBottom, 0);
    try {
      compound.AddShape(cylOrigin, identityQuat, pendingCylinder, 0);
      pendingCylinder = null;
    } finally {
      Jolt.destroy(cylOrigin);
    }

    const ri = vessel.innerRadius;
    const ro = vessel.outerRadius;
    const y0 = vessel.bottomThickness;
    const y1 = vessel.height;
    for (let i = 0; i < segments; i++) {
      const a0 = (i * 2 * Math.PI) / segments;
      const a1 = ((i + 1) * 2 * Math.PI) / segments;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const pts = [
        [ri * c0, y0, ri * s0],
        [ri * c1, y0, ri * s1],
        [ro * c0, y0, ro * s0],
        [ro * c1, y0, ro * s1],
        [ri * c0, y1, ri * s0],
        [ri * c1, y1, ri * s1],
        [ro * c0, y1, ro * s0],
        [ro * c1, y1, ro * s1],
      ];
      const hullSettings = new Jolt.ConvexHullShapeSettings();
      pendingHull = hullSettings;
      hullSettings.mDensity = densityKgM3;
      hullSettings.mMaxConvexRadius = convexRadius;
      pushPoints(Jolt, hullSettings, pts);
      const origin = new Jolt.Vec3(0, 0, 0);
      try {
        compound.AddShape(origin, identityQuat, hullSettings, 0);
        pendingHull = null;
      } finally {
        Jolt.destroy(origin);
      }
    }

    result = compound.Create();
    if (!result || result.HasError()) {
      const err = result && typeof result.GetError === 'function'
        ? result.GetError().c_str()
        : 'unknown';
      throw new Error(`glass vessel body compound failed: ${err}`);
    }
    const shape = result.Get();
    bodyPos = new Jolt.RVec3(position.x, position.y, position.z);
    bodyRot = new Jolt.Quat(orientation.x, orientation.y, orientation.z, orientation.w);
    bodySettings = new Jolt.BodyCreationSettings(
      shape,
      bodyPos,
      bodyRot,
      Jolt.EMotionType_Dynamic,
      objectLayer,
    );
    bodySettings.mMotionQuality = Jolt.EMotionQuality_LinearCast;
    body = bodyInterface.CreateBody(bodySettings);
    if (!body || !Jolt.getPointer(body)) {
      body = null;
      throw new Error('glass vessel body CreateBody failed');
    }
    bodyId = body.GetID().Clone();
    bodyInterface.AddBody(bodyId, Jolt.EActivation_Activate);
    bodyAdded = true;

    destroyQuiet(Jolt, bodySettings);
    bodySettings = null;
    destroyQuiet(Jolt, bodyPos);
    bodyPos = null;
    destroyQuiet(Jolt, bodyRot);
    bodyRot = null;
    destroyQuiet(Jolt, result);
    result = null;
    destroyQuiet(Jolt, identityQuat);
    identityQuat = null;
    destroyQuiet(Jolt, compound);
    compoundAlive = false;
    compound = null;
  } catch (error) {
    if (body) {
      try {
        if (bodyAdded) bodyInterface.RemoveBody(body.GetID());
        bodyInterface.DestroyBody(body.GetID());
      } catch (_) { /* best-effort */ }
      body = null;
    }
    destroyQuiet(Jolt, bodyId);
    bodyId = null;
    destroyQuiet(Jolt, pendingHull);
    pendingHull = null;
    destroyQuiet(Jolt, pendingCylinder);
    pendingCylinder = null;
    destroyQuiet(Jolt, bodySettings);
    bodySettings = null;
    destroyQuiet(Jolt, bodyPos);
    bodyPos = null;
    destroyQuiet(Jolt, bodyRot);
    bodyRot = null;
    destroyQuiet(Jolt, result);
    result = null;
    destroyQuiet(Jolt, identityQuat);
    identityQuat = null;
    if (compoundAlive && compound) {
      destroyQuiet(Jolt, compound);
      compoundAlive = false;
      compound = null;
    }
    throw error;
  }

  let disposed = false;
  let removed = false;
  let destroyed = false;
  const generation = bodyGeneration;

  function getSnapshot() {
    if (disposed) throw new Error('glass vessel body disposed');
    assertBetweenSteps(isStepping);
    const bottom = readJoltVec3(body.GetPosition());
    const com = readJoltVec3(body.GetCenterOfMassPosition());
    const orientationLive = readJoltQuat(body.GetRotation());
    const vCom = readJoltVec3(body.GetLinearVelocity());
    const omega = readJoltVec3(body.GetAngularVelocity());
    const r = { x: bottom.x - com.x, y: bottom.y - com.y, z: bottom.z - com.z };
    const wCrossR = cross(omega, r);
    const linearVelocity = {
      x: vCom.x + wCrossR.x,
      y: vCom.y + wCrossR.y,
      z: vCom.z + wCrossR.z,
    };
    for (const [name, vec] of [
      ['position', bottom],
      ['centerOfMass', com],
      ['linearVelocity', linearVelocity],
      ['angularVelocity', omega],
    ]) {
      if (![vec.x, vec.y, vec.z].every(Number.isFinite)) {
        throw new RangeError(`glass vessel body snapshot ${name}`);
      }
    }
    if (![orientationLive.x, orientationLive.y, orientationLive.z, orientationLive.w]
      .every(Number.isFinite)) {
      throw new RangeError('glass vessel body snapshot orientation');
    }
    return {
      position: bottom,
      orientation: orientationLive,
      centerOfMass: com,
      linearVelocity,
      angularVelocity: omega,
      bodyGeneration: generation,
    };
  }

  function dispose() {
    if (destroyed) return;
    assertBetweenSteps(isStepping);
    disposed = true;
    if (!removed) {
      bodyInterface.RemoveBody(bodyId);
      removed = true;
    }
    bodyInterface.DestroyBody(bodyId);
    destroyed = true;
    Jolt.destroy(bodyId);
    bodyId = null;
  }

  return Object.freeze({
    body,
    ownerBodyInterface: bodyInterface,
    getSnapshot,
    dispose,
    bodyGeneration: generation,
    geometry,
  });
}
