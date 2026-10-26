/** Reusable local Jolt rocket contact world (pad contacts only; no orbital gravity). */

const LOCAL_LIMIT_M = 4096;
const MAX_DT_S = 1 / 30;
const QUAT_NORM_EPS = 1e-5;
const LAYER_STATIC = 0;
const LAYER_MOVING = 1;
export const ROCKET_PAD_HALF_EXTENT_M = 512;
const FLOOR_HALF_EXTENT_M = ROCKET_PAD_HALF_EXTENT_M;
const FLOOR_HALF_THICKNESS_M = 0.05;
const CONVEX_RADIUS_M = 0.002;
const MAX_PARTS = 64;
const MAX_POINTS_PER_PART = 8192;
const MAX_TOTAL_POINTS = 16384;
const MAX_SPEED_M_S = 100000;
const MAX_ANGULAR_SPEED_RAD_S = 100;

function destroyQuiet(Jolt, obj) {
  if (!obj) return;
  try { Jolt.destroy(obj); } catch (_) { /* best-effort */ }
}

function requireFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`rocket contact ${name}`);
  }
}

function readVec3(value, name, { limit = LOCAL_LIMIT_M } = {}) {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new TypeError(`rocket contact ${name}`);
  }
  const out = [value[0], value[1], value[2]];
  for (let i = 0; i < 3; i++) {
    requireFiniteNumber(out[i], `${name}[${i}]`);
    if (Math.abs(out[i]) > limit) {
      throw new RangeError(`rocket contact ${name} exceeds ${limit}m`);
    }
  }
  return out;
}

function readVelocity(value, name, limit=MAX_SPEED_M_S) {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new TypeError(`rocket contact ${name}`);
  }
  const out = [value[0], value[1], value[2]];
  for (let i = 0; i < 3; i++) requireFiniteNumber(out[i], `${name}[${i}]`);
  if(Math.hypot(...out)>limit)throw RangeError(`rocket contact ${name} exceeds supported speed`);
  return out;
}

function readUnitQuaternion(value, name) {
  if (!Array.isArray(value) || value.length !== 4) {
    throw new TypeError(`rocket contact ${name}`);
  }
  const out = [value[0], value[1], value[2], value[3]];
  for (let i = 0; i < 4; i++) requireFiniteNumber(out[i], `${name}[${i}]`);
  const n = Math.hypot(out[0], out[1], out[2], out[3]);
  if (!(n > 0) || Math.abs(n - 1) > QUAT_NORM_EPS) {
    throw new RangeError(`rocket contact ${name} not normalized`);
  }
  return [out[0] / n, out[1] / n, out[2] / n, out[3] / n];
}

function readDt(dt) {
  requireFiniteNumber(dt, 'dt');
  if (!(dt >= 0) || dt > MAX_DT_S) {
    throw new RangeError('rocket contact dt');
  }
  return dt;
}

function validateParts(parts) {
  if (!Array.isArray(parts) || parts.length < 1 || parts.length > MAX_PARTS) {
    throw new TypeError('rocket contact parts');
  }
  const cloned = [];
  let totalPoints = 0;
  for (let p = 0; p < parts.length; p++) {
    const cloud = parts[p];
    if (!Array.isArray(cloud) || cloud.length < 4 || cloud.length > MAX_POINTS_PER_PART) {
      throw new RangeError(`rocket contact parts[${p}] needs 4..${MAX_POINTS_PER_PART} points`);
    }
    totalPoints += cloud.length;
    if (totalPoints > MAX_TOTAL_POINTS) throw new RangeError('rocket contact total point budget');
    const pts = [];
    for (let i = 0; i < cloud.length; i++) {
      const pt = cloud[i];
      if (!Array.isArray(pt) || pt.length !== 3) {
        throw new TypeError(`rocket contact parts[${p}][${i}]`);
      }
      const x = pt[0];
      const y = pt[1];
      const z = pt[2];
      requireFiniteNumber(x, `parts[${p}][${i}][0]`);
      requireFiniteNumber(y, `parts[${p}][${i}][1]`);
      requireFiniteNumber(z, `parts[${p}][${i}][2]`);
      if (Math.abs(x) > LOCAL_LIMIT_M || Math.abs(y) > LOCAL_LIMIT_M || Math.abs(z) > LOCAL_LIMIT_M) {
        throw new RangeError(`rocket contact parts[${p}][${i}] exceeds ${LOCAL_LIMIT_M}m`);
      }
      pts.push([x, y, z]);
    }
    cloned.push(pts);
  }
  return cloned;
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

function freezeVec3(v) {
  return Object.freeze([v[0], v[1], v[2]]);
}

function freezeQuat(q) {
  return Object.freeze([q[0], q[1], q[2], q[3]]);
}

function rotate(q, v) {
  const [x,y,z,w]=q;
  const tx=2*(y*v[2]-z*v[1]),ty=2*(z*v[0]-x*v[2]),tz=2*(x*v[1]-y*v[0]);
  return [v[0]+w*tx+y*tz-z*ty,v[1]+w*ty+z*tx-x*tz,v[2]+w*tz+x*ty-y*tx];
}
function cross(a,b) {
  return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
}

/**
 * Local pad-contact world for an authored rocket compound.
 * Gravity is always zero; callers supply pose/velocity each step (orbital integrator owns gravity).
 * Both position and velocity refer to the authored shape origin, not Jolt's COM.
 */
export function createRocketContactWorld({
  Jolt,
  parts,
  massKg,
  initialPosition,
  initialRotation,
  floorY = 0,
  controlledAttitude = false,
} = {}) {
  if (!Jolt || typeof Jolt.JoltSettings !== 'function') {
    throw new TypeError('rocket contact Jolt');
  }
  requireFiniteNumber(massKg, 'massKg');
  if(typeof controlledAttitude!=='boolean')throw TypeError('rocket contact controlledAttitude');
  if (!(massKg > 0) || !(massKg < 1e12)) {
    throw new RangeError('rocket contact massKg');
  }
  requireFiniteNumber(floorY, 'floorY');
  if (Math.abs(floorY) > LOCAL_LIMIT_M - 1) {
    throw new RangeError('rocket contact floorY');
  }

  // Validate authoring before any Jolt allocation/mutation.
  const validatedParts = validateParts(parts);
  const pose0 = readVec3(initialPosition, 'initialPosition');
  const rot0 = readUnitQuaternion(initialRotation, 'initialRotation');

  let settings = null;
  let staticLayer = null;
  let movingLayer = null;
  let world = null;
  let floorId = null;
  let floorAdded = false;
  let floorDestroyed = false;
  let bodyId = null;
  let bodyAdded = false;
  let bodyDestroyed = false;
  let body = null;
  let dead = false;
  let poisoned = null;
  let stepping = false;
  let listener = null;
  let touching = false;

  const poison = (error) => {
    const fault = error instanceof Error ? error : new Error(String(error));
    poisoned = new Error(`rocket contact world poisoned: ${fault.message}`);
    poisoned.cause = fault;
    return poisoned;
  };

  const assertAlive = (action) => {
    if (dead) throw new Error(`rocket contact ${action}: disposed`);
    if (poisoned) throw poisoned;
  };

  const cleanup = () => {
    const bi = world ? world.GetPhysicsSystem().GetBodyInterface() : null;
    if (bodyId && bi) {
      try {
        if (bodyAdded) {
          bi.RemoveBody(bodyId);
          bodyAdded = false;
        }
      } catch (_) { /* continue teardown */ }
      try {
        if (!bodyDestroyed) {
          bi.DestroyBody(bodyId);
          bodyDestroyed = true;
        }
      } catch (_) { /* continue teardown */ }
      destroyQuiet(Jolt, bodyId);
      bodyId = null;
      body = null;
    }
    if (floorId && bi) {
      try {
        if (floorAdded) {
          bi.RemoveBody(floorId);
          floorAdded = false;
        }
      } catch (_) { /* continue teardown */ }
      try {
        if (!floorDestroyed) {
          bi.DestroyBody(floorId);
          floorDestroyed = true;
        }
      } catch (_) { /* continue teardown */ }
      destroyQuiet(Jolt, floorId);
      floorId = null;
    }
    if (world) {
      destroyQuiet(Jolt, world);
      world = null;
    }
    destroyQuiet(Jolt,listener);listener=null;
    destroyQuiet(Jolt, settings);
    settings = null;
    destroyQuiet(Jolt, staticLayer);
    staticLayer = null;
    destroyQuiet(Jolt, movingLayer);
    movingLayer = null;
  };

  let compound = null;
  let identityQuat = null;
  let pendingHull = null;
  let createResult = null;
  let bodySettings = null;
  let bodyPos = null;
  let bodyRot = null;
  let half = null;
  let floorShape = null;
  let floorPos = null;
  let floorRot = null;
  let floorCreation = null;
  let gravity = null;
  let shapeCenter = null;

  try {
    settings = new Jolt.JoltSettings();
    settings.mMaxWorkerThreads = 0;
    const pairs = new Jolt.ObjectLayerPairFilterTable(2);
    pairs.EnableCollision(LAYER_STATIC, LAYER_MOVING);
    settings.mObjectLayerPairFilter = pairs;
    const broad = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
    settings.mBroadPhaseLayerInterface = broad;
    staticLayer = new Jolt.BroadPhaseLayer(0);
    movingLayer = new Jolt.BroadPhaseLayer(1);
    broad.MapObjectToBroadPhaseLayer(LAYER_STATIC, staticLayer);
    broad.MapObjectToBroadPhaseLayer(LAYER_MOVING, movingLayer);
    settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
      broad, 2, pairs, 2,
    );
    world = new Jolt.JoltInterface(settings);
    Jolt.destroy(settings);
    settings = null;

    const system = world.GetPhysicsSystem();
    const bodyInterface = system.GetBodyInterface();
    listener=new Jolt.ContactListenerJS();
    listener.OnContactValidate=()=>Jolt.ValidateResult_AcceptAllContactsForThisBodyPair;
    listener.OnContactAdded=()=>{touching=true;};
    listener.OnContactPersisted=()=>{touching=true;};
    listener.OnContactRemoved=()=>{};
    system.SetContactListener(listener);
    const physics = system.GetPhysicsSettings();
    // Tight contact budget for a ~50 m vehicle on a finite pad (meters, not micro-glass).
    physics.mPenetrationSlop = 0.001;
    physics.mSpeculativeContactDistance = 0.02;
    physics.mManifoldTolerance = 0.001;
    physics.mNumPositionSteps = 8;
    physics.mLinearCastThreshold = 0.05;
    physics.mLinearCastMaxPenetration = 0.001;
    system.SetPhysicsSettings(physics);

    gravity = new Jolt.Vec3(0, 0, 0);
    try {
      system.SetGravity(gravity);
    } finally {
      Jolt.destroy(gravity);
      gravity = null;
    }

    compound = new Jolt.StaticCompoundShapeSettings();
    identityQuat = new Jolt.Quat(0, 0, 0, 1);
    for (let i = 0; i < validatedParts.length; i++) {
      const hullSettings = new Jolt.ConvexHullShapeSettings();
      pendingHull = hullSettings;
      hullSettings.mMaxConvexRadius = CONVEX_RADIUS_M;
      pushPoints(Jolt, hullSettings, validatedParts[i]);
      const origin = new Jolt.Vec3(0, 0, 0);
      try {
        compound.AddShape(origin, identityQuat, hullSettings, 0);
        pendingHull = null;
      } finally {
        Jolt.destroy(origin);
      }
    }

    createResult = compound.Create();
    if (!createResult || createResult.HasError()) {
      const err = createResult && typeof createResult.GetError === 'function'
        ? createResult.GetError().c_str()
        : 'unknown';
      throw new Error(`rocket contact compound failed: ${err}`);
    }
    const shape = createResult.Get();
    const center = shape.GetCenterOfMass();
    shapeCenter = [center.GetX(),center.GetY(),center.GetZ()];
    bodyPos = new Jolt.RVec3(pose0[0], pose0[1], pose0[2]);
    bodyRot = new Jolt.Quat(rot0[0], rot0[1], rot0[2], rot0[3]);
    bodySettings = new Jolt.BodyCreationSettings(
      shape,
      bodyPos,
      bodyRot,
      Jolt.EMotionType_Dynamic,
      LAYER_MOVING,
    );
    bodySettings.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
    bodySettings.mMassPropertiesOverride.mMass = massKg;
    bodySettings.mMotionQuality = Jolt.EMotionQuality_LinearCast;
    bodySettings.mLinearDamping = 0;
    bodySettings.mAngularDamping = 0;
    bodySettings.mRestitution = 0;
    bodySettings.mFriction = 0.8;
    bodySettings.mMaxLinearVelocity=MAX_SPEED_M_S;
    bodySettings.mMaxAngularVelocity=MAX_ANGULAR_SPEED_RAD_S;
    if(controlledAttitude)bodySettings.mAllowedDOFs=Jolt.EAllowedDOFs_TranslationX
      |Jolt.EAllowedDOFs_TranslationY|Jolt.EAllowedDOFs_TranslationZ;
    body = bodyInterface.CreateBody(bodySettings);
    if (!body || !Jolt.getPointer(body)) {
      body = null;
      throw new Error('rocket contact CreateBody failed');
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
    destroyQuiet(Jolt, createResult);
    createResult = null;
    destroyQuiet(Jolt, identityQuat);
    identityQuat = null;
    destroyQuiet(Jolt, compound);
    compound = null;

    half = new Jolt.Vec3(FLOOR_HALF_EXTENT_M, FLOOR_HALF_THICKNESS_M, FLOOR_HALF_EXTENT_M);
    floorShape = new Jolt.BoxShape(half, 0.001);
    floorShape.AddRef();
    floorPos = new Jolt.RVec3(0, floorY - FLOOR_HALF_THICKNESS_M, 0);
    floorRot = new Jolt.Quat(0, 0, 0, 1);
    floorCreation = new Jolt.BodyCreationSettings(
      floorShape,
      floorPos,
      floorRot,
      Jolt.EMotionType_Static,
      LAYER_STATIC,
    );
    floorCreation.mFriction = 0.9;
    floorCreation.mRestitution = 0;
    const floor = bodyInterface.CreateBody(floorCreation);
    if (!floor || !Jolt.getPointer(floor)) {
      throw new Error('rocket contact floor allocation failed');
    }
    floorId = floor.GetID().Clone();
    bodyInterface.AddBody(floorId, Jolt.EActivation_DontActivate);
    floorAdded = true;
    floorShape.Release();
    floorShape = null;
    // Shape ownership transferred through BodyCreationSettings.
    for (const value of [floorCreation, floorRot, floorPos, half]) {
      destroyQuiet(Jolt, value);
    }
    floorCreation = null;
    floorRot = null;
    floorPos = null;
    half = null;
    floorShape = null;

    system.OptimizeBroadPhase();
  } catch (error) {
    destroyQuiet(Jolt, pendingHull);
    pendingHull = null;
    destroyQuiet(Jolt, bodySettings);
    bodySettings = null;
    destroyQuiet(Jolt, bodyPos);
    bodyPos = null;
    destroyQuiet(Jolt, bodyRot);
    bodyRot = null;
    destroyQuiet(Jolt, createResult);
    createResult = null;
    destroyQuiet(Jolt, identityQuat);
    identityQuat = null;
    destroyQuiet(Jolt, compound);
    compound = null;
    destroyQuiet(Jolt, gravity);
    gravity = null;
    destroyQuiet(Jolt, floorCreation);
    floorCreation = null;
    if (floorShape) { floorShape.Release(); floorShape = null; }
    destroyQuiet(Jolt, floorRot);
    floorRot = null;
    destroyQuiet(Jolt, floorPos);
    floorPos = null;
    destroyQuiet(Jolt, half);
    half = null;
    try {
      cleanup();
    } catch (failure) {
      throw new AggregateError([error, failure], 'rocket contact initialization failed');
    }
    throw error;
  }

  const readSnapshot = (bodyInterface) => {
    const p = bodyInterface.GetPosition(bodyId);
    const r = bodyInterface.GetRotation(bodyId);
    const v = bodyInterface.GetLinearVelocity(bodyId);
    const w = bodyInterface.GetAngularVelocity(bodyId);
    const position = [p.GetX(), p.GetY(), p.GetZ()];
    const rotation = [r.GetX(), r.GetY(), r.GetZ(), r.GetW()];
    const comVelocity = [v.GetX(), v.GetY(), v.GetZ()];
    const angularVelocity = [w.GetX(), w.GetY(), w.GetZ()];
    const rotationalVelocity=cross(angularVelocity,rotate(rotation,shapeCenter));
    const velocity=comVelocity.map((value,i)=>value-rotationalVelocity[i]);
    for (const [name, vec] of [
      ['position', position],
      ['velocity', velocity],
      ['angularVelocity', angularVelocity],
    ]) {
      for (let i = 0; i < 3; i++) {
        if (!Number.isFinite(vec[i])) throw new RangeError(`rocket contact snapshot ${name}`);
      }
    }
    for (let i = 0; i < 4; i++) {
      if (!Number.isFinite(rotation[i])) throw new RangeError('rocket contact snapshot rotation');
    }
    if (Math.abs(position[0]) > LOCAL_LIMIT_M
      || Math.abs(position[1]) > LOCAL_LIMIT_M
      || Math.abs(position[2]) > LOCAL_LIMIT_M) {
      throw new RangeError('rocket contact snapshot left local volume');
    }
    return {
      touching,
      position: freezeVec3(position),
      rotation: freezeQuat(rotation),
      velocity: freezeVec3(velocity),
      angularVelocity: freezeVec3(angularVelocity),
    };
  };

  const step = (args = {}) => {
    assertAlive('step');
    if (stepping) throw new Error('rocket contact reentrant step');
    // Validate the entire command before mutating the solver.
    const dt = readDt(args.dt);
    const position = readVec3(args.position, 'position');
    const rotation = readUnitQuaternion(args.rotation, 'rotation');
    const velocity = readVelocity(args.velocity, 'velocity');
    const angularVelocity = readVelocity(args.angularVelocity, 'angularVelocity',MAX_ANGULAR_SPEED_RAD_S);
    if(controlledAttitude&&angularVelocity.some(v=>v!==0))throw RangeError('rocket contact controlled angular velocity');
    const currentMass=args.massKg??massKg;
    requireFiniteNumber(currentMass,'massKg');
    if(!(currentMass>0&&currentMass<1e12))throw RangeError('rocket contact massKg');

    const system = world.GetPhysicsSystem();
    const bodyInterface = system.GetBodyInterface();
    let pos = null;
    let rot = null;
    let lin = null;
    let ang = null;
    stepping = true;
    try {
      pos = new Jolt.RVec3(position[0], position[1], position[2]);
      rot = new Jolt.Quat(rotation[0], rotation[1], rotation[2], rotation[3]);
      const rotationalVelocity=cross(angularVelocity,rotate(rotation,shapeCenter));
      lin = new Jolt.Vec3(...velocity.map((value,i)=>value+rotationalVelocity[i]));
      ang = new Jolt.Vec3(angularVelocity[0], angularVelocity[1], angularVelocity[2]);
      body.GetMotionProperties().ScaleToMass(currentMass);
      bodyInterface.SetPositionRotationAndVelocity(bodyId, pos, rot, lin, ang);
      bodyInterface.ActivateBody(bodyId);
      touching=false;
      if (dt>0) world.Step(dt, 1);
      return Object.freeze(readSnapshot(bodyInterface));
    } catch (error) {
      throw poison(error);
    } finally {
      stepping = false;
      destroyQuiet(Jolt, pos);
      destroyQuiet(Jolt, rot);
      destroyQuiet(Jolt, lin);
      destroyQuiet(Jolt, ang);
    }
  };

  const dispose = () => {
    if (dead) return;
    if (stepping) throw new Error('cannot dispose rocket contact during a physics step');
    dead = true;
    cleanup();
  };

  return Object.freeze({ step, dispose });
}
