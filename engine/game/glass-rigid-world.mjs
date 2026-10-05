import { createGlassVesselBody } from '../physics/glass-vessel-body.mjs';
import {
  createLiquidRigidFeedbackConsumer,
  LiquidRigidFeedbackConsumerAbi,
} from '../physics/liquid-rigid-feedback.mjs';

const IDENTITY_AXES = Object.freeze([
  Object.freeze([1, 0, 0]),
  Object.freeze([0, 1, 0]),
  Object.freeze([0, 0, 1]),
]);
const SOLVER_ORIGIN = Object.freeze([0, 0, 0]);

function cloneVec3(v) {
  return { x: v.x, y: v.y, z: v.z };
}

/** Dedicated glass world: whole-world speculative restore must never rewind other actors. */
export function createGlassRigidWorld({
  Jolt, scene, createPlanner, reactionFeedback = false,
} = {}) {
  if (scene?.coordinateSpace !== 'solver-local' || !Number.isFinite(scene.floorY)
    || Math.abs(scene.floorY) > 4095 || typeof createPlanner !== 'function') {
    throw TypeError('rigid glass requires local authored scene and frame planner');
  }
  if (typeof reactionFeedback !== 'boolean') {
    throw TypeError('rigid glass reactionFeedback must be boolean');
  }
  let world, body, floorId, planner, settings, staticLayer, movingLayer, consumer;
  let stepping = false, dead = false, poisoned = null;
  let floorAdded = false, floorDestroyed = false;
  let outstandingPlan = false;
  let reactionWindow = false;
  let reactionSatisfied = false;
  let expectedReactionFrame = 1;
  const ownerGeneration = 1;
  const solverFrameGeneration = 1;

  const poisonWorld = (error) => {
    const fault = error instanceof Error ? error : new Error(String(error));
    poisoned = new Error(`rigid glass world poisoned: ${fault.message}`);
    poisoned.cause = fault;
    return poisoned;
  };

  const assertAlive = (action) => {
    if (dead) throw Error(`rigid glass ${action}: disposed`);
    if (poisoned) throw poisoned;
  };

  const cleanup = () => {
    // Retire dependants first; a failed body cleanup must keep its world alive.
    consumer?.dispose(); consumer = null;
    planner?.dispose(); planner = null;
    body?.dispose(); body = null;
    if (floorId && world) {
      const bi = world.GetPhysicsSystem().GetBodyInterface();
      if (floorAdded) { bi.RemoveBody(floorId); floorAdded = false; }
      if (!floorDestroyed) { bi.DestroyBody(floorId); floorDestroyed = true; }
      Jolt.destroy(floorId); floorId = null;
    }
    if (world) { Jolt.destroy(world); world = null; }
    if (settings) { Jolt.destroy(settings); settings = null; }
    if (staticLayer) { Jolt.destroy(staticLayer); staticLayer = null; }
    if (movingLayer) { Jolt.destroy(movingLayer); movingLayer = null; }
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

    let reactionCapture = null;
    if (reactionFeedback) {
      const bodyGeneration = body.bodyGeneration;
      consumer = createLiquidRigidFeedbackConsumer({
        Jolt,
        ownerGeneration,
        bodyGeneration,
        solverFrameGeneration,
        frame: { origin: SOLVER_ORIGIN, axes: IDENTITY_AXES },
        getBodyContext: () => {
          if (dead || poisoned) return null;
          return {
            body: body.body,
            bodyInterface,
            ownerGeneration,
            bodyGeneration,
            solverFrameGeneration,
            isStepping: stepping,
          };
        },
      });
      reactionCapture = Object.freeze({
        ownerGeneration,
        bodyGeneration,
        solverFrameGeneration,
        momentReference: LiquidRigidFeedbackConsumerAbi.MOMENT_REFERENCE,
        origin: SOLVER_ORIGIN,
        axes: IDENTITY_AXES,
      });
    }

    const wrapPlan = (plan) => {
      outstandingPlan = true;
      reactionWindow = false;
      return Object.freeze({
        packets: plan.packets,
        finalSnapshot: plan.finalSnapshot,
        get identity() { return plan.identity; },
        commit(actualAcceptedFeedback) {
          assertAlive('commit');
          const result = plan.commit(actualAcceptedFeedback);
          outstandingPlan = false;
          reactionWindow = true;
          reactionSatisfied = false;
          return result;
        },
        cancel() {
          assertAlive('cancel');
          plan.cancel();
          outstandingPlan = false;
          reactionWindow = false;
        },
      });
    };

    const prepare = (intent, dt) => {
      assertAlive('prepare');
      if (reactionFeedback && reactionWindow && !reactionSatisfied)
        throw Error('rigid glass prepare requires previous reaction feedback');
      if (reactionFeedback) {
        if (!Number.isFinite(dt) || !(dt > 0) || dt > scene.fixedStep) {
          throw new RangeError(
            'coupled glass reaction prepare requires a single substep dt <= scene.fixedStep',
          );
        }
      }
      reactionWindow = false;
      const plan = planner.prepare(intent, dt);
      return reactionFeedback ? wrapPlan(plan) : plan;
    };

    const applyReaction = (decodedSnapshot) => {
      assertAlive('applyReaction');
      if (!reactionFeedback || !consumer) {
        throw Error('rigid glass reactionFeedback disabled');
      }
      if (outstandingPlan) {
        throw Error('rigid glass applyReaction rejected: plan pending between trial and commit');
      }
      if (!reactionWindow) {
        throw Error('rigid glass applyReaction requires a committed plan before next prepare');
      }
      if (stepping !== false) {
        throw Error('rigid glass applyReaction requires between-step phase');
      }
      if (!decodedSnapshot || typeof decodedSnapshot !== 'object') {
        throw TypeError('rigid glass applyReaction snapshot');
      }
      if (decodedSnapshot.accepted !== true) {
        throw RangeError('rigid glass applyReaction requires accepted:true');
      }
      const requiredFrame = reactionSatisfied ? expectedReactionFrame - 1 : expectedReactionFrame;
      if (decodedSnapshot.frameId !== requiredFrame)
        throw RangeError('rigid glass reaction frame chronology must match committed substep');

      let applied;
      try {
        applied = consumer.apply(decodedSnapshot);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/jolt fault|poisoned/i.test(message)) throw poisonWorld(error);
        throw error;
      }
      if (!reactionSatisfied) { expectedReactionFrame++; reactionSatisfied = true; }

      let snap;
      try {
        snap = body.getSnapshot();
        if (applied === true) {
          // Pose stays the exact packed GPU-accepted commit; refresh velocities only.
          scene.vessel.linearVelocity = cloneVec3(snap.linearVelocity);
          scene.vessel.angularVelocity = cloneVec3(snap.angularVelocity);
        }
      } catch (error) {
        throw poisonWorld(error);
      }

      return Object.freeze({
        applied: applied === true,
        frameId: decodedSnapshot.frameId >>> 0,
        linear: Object.freeze([
          decodedSnapshot.linear[0], decodedSnapshot.linear[1], decodedSnapshot.linear[2],
        ]),
        angular: Object.freeze([
          decodedSnapshot.angular[0], decodedSnapshot.angular[1], decodedSnapshot.angular[2],
        ]),
        body: Object.freeze({
          position: Object.freeze(cloneVec3(snap.position)),
          orientation: Object.freeze({ ...snap.orientation }),
          centerOfMass: Object.freeze(cloneVec3(snap.centerOfMass)),
          linearVelocity: Object.freeze(cloneVec3(snap.linearVelocity)),
          angularVelocity: Object.freeze(cloneVec3(snap.angularVelocity)),
          bodyGeneration: snap.bodyGeneration,
        }),
      });
    };

    const api = {
      prepare,
      getSnapshot() { assertAlive('getSnapshot'); return body.getSnapshot(); },
      dispose() {
        if (stepping) throw Error('cannot dispose rigid glass during a physics step');
        dead = true;
        outstandingPlan = false;
        reactionWindow = false;
        cleanup();
      },
    };
    if (reactionFeedback) {
      api.applyReaction = applyReaction;
      api.reactionCapture = reactionCapture;
    }
    return Object.freeze(api);
  } catch (error) {
    try { cleanup(); } catch (failure) { throw new AggregateError([error, failure], 'rigid glass initialization failed'); }
    throw error;
  }
}
