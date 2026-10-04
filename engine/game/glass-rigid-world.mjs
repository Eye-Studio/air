import { createGlassVesselBody } from '../physics/glass-vessel-body.mjs';

/** Dedicated glass world: whole-world speculative restore must never rewind other actors. */
export function createGlassRigidWorld({ Jolt, scene, createPlanner }) {
  if (scene?.coordinateSpace !== 'solver-local' || !Number.isFinite(scene.floorY)
    || Math.abs(scene.floorY) > 4095 || typeof createPlanner !== 'function') {
    throw TypeError('rigid glass requires local authored scene and frame planner');
  }
  let world, body, floorId, planner, settings, staticLayer, movingLayer;
  let stepping = false, dead = false;
  let floorAdded = false;
  const cleanup = () => {
    const errors = [];
    for (const action of [() => planner?.dispose(), () => body?.dispose(), () => {
      if (floorId && world) {
        const bi = world.GetPhysicsSystem().GetBodyInterface();
        if (floorAdded) bi.RemoveBody(floorId);
        bi.DestroyBody(floorId);
      }
    }]) { try { action(); } catch (error) { errors.push(error); } }
    for (const value of [floorId, world, settings, staticLayer, movingLayer]) {
      if (value) { try { Jolt.destroy(value); } catch (error) { errors.push(error); } }
    }
    floorId = world = settings = staticLayer = movingLayer = null;
    if (errors.length) throw new AggregateError(errors, 'rigid glass world cleanup failed');
  };
  try {
    settings = new Jolt.JoltSettings(); settings.mMaxWorkerThreads = 0;
    const pairs = new Jolt.ObjectLayerPairFilterTable(2); pairs.EnableCollision(0, 1);
    settings.mObjectLayerPairFilter = pairs;
    const broad = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
    settings.mBroadPhaseLayerInterface = broad;
    staticLayer = new Jolt.BroadPhaseLayer(0); movingLayer = new Jolt.BroadPhaseLayer(1);
    broad.MapObjectToBroadPhaseLayer(0, staticLayer); broad.MapObjectToBroadPhaseLayer(1, movingLayer);
    settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(broad, 2, pairs, 2);
    world = new Jolt.JoltInterface(settings); Jolt.destroy(settings); settings = null;
    const system = world.GetPhysicsSystem(), bodyInterface = system.GetBodyInterface();
    const physics = system.GetPhysicsSettings();
    physics.mPenetrationSlop = 1e-5;
    physics.mSpeculativeContactDistance = .001;
    physics.mManifoldTolerance = 1e-5;
    physics.mLinearCastThreshold = .1;
    physics.mLinearCastMaxPenetration = .01;
    system.SetPhysicsSettings(physics);
    const gravity = new Jolt.Vec3(0, -9.81, 0);
    try { system.SetGravity(gravity); } finally { Jolt.destroy(gravity); }
    body = createGlassVesselBody({ Jolt, bodyInterface, vessel: scene.vessel,
      objectLayer: 1, isStepping: () => stepping });
    let half, shape, position, rotation, creation;
    try {
      half = new Jolt.Vec3(4096, .05, 4096); shape = new Jolt.BoxShape(half, .001);
      position = new Jolt.RVec3(0, scene.floorY - .05, 0); rotation = new Jolt.Quat(0, 0, 0, 1);
      creation = new Jolt.BodyCreationSettings(shape, position, rotation, Jolt.EMotionType_Static, 0);
      const floor = bodyInterface.CreateBody(creation);
      if (!floor || !Jolt.getPointer(floor)) throw Error('glass floor allocation failed');
      floorId = floor.GetID().Clone(); bodyInterface.AddBody(floorId, Jolt.EActivation_DontActivate);
      floorAdded = true;
    } finally {
      // Shape ownership transfers through BodyCreationSettings to the floor body.
      for (const value of [creation, rotation, position, half]) if (value) Jolt.destroy(value);
      if (shape && !creation) Jolt.destroy(shape);
    }
    system.OptimizeBroadPhase();
    planner = createPlanner({ Jolt, world, scene, vesselBody: body, bodyInterface,
      isStepping: () => stepping, setStepping: value => {
        if (typeof value !== 'boolean') throw TypeError('invalid rigid step phase');
        stepping = value;
      } });
    return Object.freeze({
      prepare(intent, dt) { if (dead) throw Error('rigid glass disposed'); return planner.prepare(intent, dt); },
      getSnapshot() { if (dead) throw Error('rigid glass disposed'); return body.getSnapshot(); },
      dispose() {
        if (dead) return;
        if (stepping) throw Error('cannot dispose rigid glass during a physics step');
        dead = true; cleanup();
      },
    });
  } catch (error) {
    try { cleanup(); } catch (failure) { throw new AggregateError([error, failure], 'rigid glass initialization failed'); }
    throw error;
  }
}
