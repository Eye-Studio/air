import { packLiquidMotionParameters } from '../water/motion-packet.mjs';
import { applyGlassVesselControl } from '../physics/glass-vessel-controls.mjs';

const POSE_TOL = 1e-6;
const MAX_ANGULAR = Math.PI / 2;
const GRAVITY = Object.freeze({ x: 0, y: -9.81, z: 0 });

function destroyQuiet(Jolt, obj) {
  if (!obj) return;
  try { Jolt.destroy(obj); } catch (_) { /* best-effort native teardown */ }
}

function requireFinitePositiveDt(dt, fixedStep) {
  if (!Number.isFinite(fixedStep) || fixedStep <= 0 || fixedStep > 1) {
    throw new RangeError('invalid glass fixed step');
  }
  if (!Number.isFinite(dt) || dt <= 0 || dt > fixedStep * 16) {
    throw new RangeError('glass rigid frame requires 1..16 positive substeps');
  }
}

function cloneVec3(v) {
  return { x: v.x, y: v.y, z: v.z };
}

function cloneQuat(q) {
  return { x: q.x, y: q.y, z: q.z, w: q.w };
}

function poseError(bodyPose, scenePose) {
  const dp = Math.hypot(
    bodyPose.position.x - scenePose.position.x,
    bodyPose.position.y - scenePose.position.y,
    bodyPose.position.z - scenePose.position.z,
  );
  let dq = Math.hypot(
    bodyPose.orientation.x - scenePose.orientation.x,
    bodyPose.orientation.y - scenePose.orientation.y,
    bodyPose.orientation.z - scenePose.orientation.z,
    bodyPose.orientation.w - scenePose.orientation.w,
  );
  const antipodal = Math.hypot(
    bodyPose.orientation.x + scenePose.orientation.x,
    bodyPose.orientation.y + scenePose.orientation.y,
    bodyPose.orientation.z + scenePose.orientation.z,
    bodyPose.orientation.w + scenePose.orientation.w,
  );
  dq = Math.min(dq, antipodal);
  return Math.max(dp, dq);
}

function quaternionChord(q0, q1) {
  let b = [q1[0], q1[1], q1[2], q1[3]];
  if (q0.reduce((s, v, i) => s + v * b[i], 0) < 0) b = b.map(v => -v);
  return 4 * Math.asin(Math.min(1, Math.hypot(
    b[0] - q0[0], b[1] - q0[1], b[2] - q0[2], b[3] - q0[3],
  ) / 2));
}

function assertExactF32Pose(feedback, packet) {
  if (!feedback || typeof feedback !== 'object') {
    throw new TypeError('commit requires actual accepted feedback pose');
  }
  const { position, orientation } = feedback;
  if (!position || !orientation) throw new TypeError('commit feedback needs position and orientation');
  const ends = [
    [position.x, packet[20]], [position.y, packet[21]], [position.z, packet[22]],
    [orientation.x, packet[24]], [orientation.y, packet[25]],
    [orientation.z, packet[26]], [orientation.w, packet[27]],
  ];
  for (const [actual, expected] of ends) {
    if (!Number.isFinite(actual) || actual !== expected) {
      throw new RangeError('commit feedback must match last packet exact f32 sign-canonical endpoints');
    }
  }
}

function restoreOrPoison(Jolt, system, recorder, poison) {
  if (!recorder) throw poison(new Error('glass rigid frame missing state recorder'));
  try {
    recorder.Rewind();
    const ok = system.RestoreState(recorder);
    if (ok !== true) throw new Error('PhysicsSystem.RestoreState rejected');
  } catch (error) {
    throw poison(error);
  }
}

/**
 * Speculative rigid Jolt frame planner for ordinary glass scene integration.
 * Dedicated caller-owned world: SaveState/RestoreState capture the entire world.
 * Produces a rigid trajectory for GPU fluid; no fluid reaction is applied here.
 */
export function createGlassRigidFramePlanner({
  Jolt,
  world,
  scene,
  vesselBody,
  bodyInterface,
  isStepping,
  setStepping,
} = {}) {
  if (!Jolt || typeof Jolt.StateRecorderImpl !== 'function' || typeof Jolt.destroy !== 'function') {
    throw new TypeError('glass rigid frame requires Jolt 1.1.0 StateRecorderImpl');
  }
  if (!world || typeof world.Step !== 'function' || typeof world.GetPhysicsSystem !== 'function') {
    throw new TypeError('glass rigid frame requires caller-owned JoltInterface world');
  }
  if (!scene || scene.coordinateSpace !== 'solver-local' || !scene.vessel) {
    throw new TypeError('glass rigid frame requires a solver-local scene');
  }
  if (!vesselBody || typeof vesselBody.getSnapshot !== 'function') {
    throw new TypeError('glass rigid frame requires vesselBody handle');
  }
  if (!bodyInterface || typeof bodyInterface.SetLinearVelocity !== 'function') {
    throw new TypeError('glass rigid frame requires bodyInterface');
  }
  if (typeof isStepping !== 'function' || typeof setStepping !== 'function') {
    throw new TypeError('glass rigid frame requires isStepping/setStepping phase callbacks');
  }

  const system = world.GetPhysicsSystem();
  if (!system || typeof system.SaveState !== 'function' || typeof system.RestoreState !== 'function') {
    throw new TypeError('glass rigid frame world must expose PhysicsSystem SaveState/RestoreState');
  }
  const interfacePointer = Jolt.getPointer(system.GetBodyInterface());
  if (!interfacePointer || interfacePointer !== Jolt.getPointer(bodyInterface)
    || interfacePointer !== Jolt.getPointer(vesselBody.ownerBodyInterface)) {
    throw Error('glass rigid frame body/world provenance mismatch');
  }
  const assertGeometry = () => {
    for (const key of ['innerRadius', 'outerRadius', 'height', 'bottomThickness']) {
      if (Math.fround(scene.vessel[key]) !== Math.fround(vesselBody.geometry?.[key])) {
        throw Error('glass rigid frame collider/scene geometry mismatch');
      }
    }
  };
  assertGeometry();

  let disposed = false;
  let preparing = false;
  let committing = false;
  let pendingPlan = null;
  let poisoned = null;

  const poison = (error) => {
    const fault = error instanceof Error ? error : new Error(String(error));
    poisoned = new Error(`glass rigid frame poisoned: ${fault.message}`);
    poisoned.cause = fault;
    return poisoned;
  };

  const assertUsable = (action) => {
    if (poisoned) throw poisoned;
    if (disposed) throw new Error(`glass rigid frame ${action}: disposed`);
  };

  const controlAdapter = () => ({
    Jolt, bodyInterface, vesselBody, isStepping,
  });

  function releasePlan(slot) {
    if (!slot) return;
    destroyQuiet(Jolt, slot.trialRecorder);
    slot.trialRecorder = null;
    slot.status = 'released';
  }

  function cancelPending(reason) {
    if (!pendingPlan) return;
    const slot = pendingPlan;
    pendingPlan = null;
    slot.status = 'cancelled';
    releasePlan(slot);
    if (reason) throw reason;
  }

  function prepare(intent, dt) {
    assertUsable('prepare');
    if (preparing) throw new Error('glass rigid frame prepare reentry');
    if (committing) throw new Error('glass rigid frame commit reentry');
    if (pendingPlan) throw new Error('glass rigid frame prepare overlap: plan pending');
    assertGeometry();
    requireFinitePositiveDt(dt, scene.fixedStep);
    if (isStepping() !== false) throw new Error('glass rigid frame prepare requires between-step phase');

    const steps = Math.ceil(dt / scene.fixedStep);
    const subDt = dt / steps;

    let originalRecorder = null;
    let trialRecorder = null;
    let trialActive = false;
    const packets = [];
    let finalSnapshot = null;
    const scenePoseBefore = {
      position: cloneVec3(scene.vessel.pose.position),
      orientation: cloneQuat(scene.vessel.pose.orientation),
    };
    preparing = true;

    try {
      const initial = vesselBody.getSnapshot();
      if (poseError(initial, scene.vessel.pose) > POSE_TOL) {
        throw new RangeError('glass rigid frame body/scene pose mismatch; refusing hidden teleport');
      }

      originalRecorder = new Jolt.StateRecorderImpl();
      system.SaveState(originalRecorder);

      let prevPosition = cloneVec3(scene.vessel.pose.position);
      let prevOrientation = cloneQuat(scene.vessel.pose.orientation);
      let committedPreviousQuaternion = new Float32Array([
        Math.fround(prevOrientation.x), Math.fround(prevOrientation.y),
        Math.fround(prevOrientation.z), Math.fround(prevOrientation.w),
      ]);

      trialActive = true;
      for (let i = 0; i < steps; i++) {
        if (isStepping() !== false) {
          throw new Error('glass rigid frame substep requires between-step phase');
        }
        applyGlassVesselControl(controlAdapter(), intent);

        setStepping(true);
        try {
          world.Step(subDt, 1);
        } finally {
          setStepping(false);
        }

        const end = vesselBody.getSnapshot();
        const omega = Math.hypot(end.angularVelocity.x, end.angularVelocity.y, end.angularVelocity.z);
        const intentOmega = intent?.active
          ? Math.hypot(
            intent.angularVelocity?.x ?? 0,
            intent.angularVelocity?.y ?? 0,
            intent.angularVelocity?.z ?? 0,
          )
          : omega;
        const speedPath = Math.max(omega, intentOmega) * subDt;
        if (speedPath > MAX_ANGULAR + 1e-10) {
          throw new RangeError('glass rigid frame angular speed exceeds pi/2 per substep');
        }

        const q0 = [
          committedPreviousQuaternion[0], committedPreviousQuaternion[1],
          committedPreviousQuaternion[2], committedPreviousQuaternion[3],
        ];
        const q1n = [
          Math.fround(end.orientation.x), Math.fround(end.orientation.y),
          Math.fround(end.orientation.z), Math.fround(end.orientation.w),
        ];
        const chord = quaternionChord(q0, q1n);
        if (chord > MAX_ANGULAR + 1e-10) {
          throw new RangeError('glass rigid frame quaternion chord exceeds pi/2 per substep');
        }
        const authoredAngularPath = Math.max(chord, speedPath);

        const trialVessel = {
          innerRadius: scene.vessel.innerRadius,
          outerRadius: scene.vessel.outerRadius,
          height: scene.vessel.height,
          bottomThickness: scene.vessel.bottomThickness,
          previousPose: {
            position: cloneVec3(prevPosition),
            orientation: cloneQuat(prevOrientation),
          },
          pose: {
            position: cloneVec3(end.position),
            orientation: cloneQuat(end.orientation),
          },
        };

        const packet = packLiquidMotionParameters({
          vessel: trialVessel,
          dt: subDt,
          gravity: GRAVITY,
          radius: scene.radius,
          tolerance: scene.tolerance,
          authoredAngularPath,
          committedPreviousQuaternion,
          floorY: scene.floorY,
        });

        if (i > 0) {
          const previous = packets[i - 1];
          const positionMatches = [0, 1, 2].every(k => packet[12 + k] === previous[20 + k]);
          const same = [0, 1, 2, 3].every(k => packet[16 + k] === previous[24 + k]);
          const opposite = [0, 1, 2, 3].every(k => packet[16 + k] === -previous[24 + k]);
          if (!positionMatches || !(same || opposite)) {
            throw new RangeError('discontinuous speculative vessel frame');
          }
        }

        packets.push(packet);
        prevPosition = { x: packet[20], y: packet[21], z: packet[22] };
        prevOrientation = { x: packet[24], y: packet[25], z: packet[26], w: packet[27] };
        committedPreviousQuaternion = packet.slice(24, 28);
        finalSnapshot = Object.freeze({
          position: Object.freeze(cloneVec3(end.position)),
          orientation: Object.freeze(cloneQuat(end.orientation)),
          centerOfMass: Object.freeze(cloneVec3(end.centerOfMass)),
          linearVelocity: Object.freeze(cloneVec3(end.linearVelocity)),
          angularVelocity: Object.freeze(cloneVec3(end.angularVelocity)),
          bodyGeneration: end.bodyGeneration,
        });
      }

      trialRecorder = new Jolt.StateRecorderImpl();
      system.SaveState(trialRecorder);

      restoreOrPoison(Jolt, system, originalRecorder, poison);
      trialActive = false;
      destroyQuiet(Jolt, originalRecorder);
      originalRecorder = null;

      // Prepare must not mutate authored scene pose.
      const sceneNow = scene.vessel.pose;
      if (sceneNow.position.x !== scenePoseBefore.position.x
        || sceneNow.position.y !== scenePoseBefore.position.y
        || sceneNow.position.z !== scenePoseBefore.position.z
        || sceneNow.orientation.x !== scenePoseBefore.orientation.x
        || sceneNow.orientation.y !== scenePoseBefore.orientation.y
        || sceneNow.orientation.z !== scenePoseBefore.orientation.z
        || sceneNow.orientation.w !== scenePoseBefore.orientation.w) {
        throw poison(new Error('glass rigid frame prepare mutated scene pose'));
      }

      const slot = {
        status: 'pending',
        trialRecorder,
        identity: Symbol('glass-rigid-frame-plan'),
      };
      const privatePackets = packets.map(packet => packet.slice());
      const frozenPackets = Object.freeze(packets.map(packet => packet.slice()));
      const plan = Object.freeze({
        packets: frozenPackets,
        finalSnapshot,
        get identity() { return slot.identity; },
        commit(actualAcceptedFeedback) {
          assertUsable('commit');
          if (committing) throw new Error('glass rigid frame commit reentry');
          if (slot.status !== 'pending' || pendingPlan !== slot) {
            throw new Error('glass rigid frame commit: plan not pending');
          }
          if (isStepping() !== false) {
            throw new Error('glass rigid frame commit requires between-step phase');
          }
          const last = privatePackets[privatePackets.length - 1];
          assertGeometry();
          for (let i = 0; i < privatePackets.length; i++) {
            if (!privatePackets[i].every((value, k) => value === frozenPackets[i][k])) {
              throw Error('glass rigid frame submitted packet mutated');
            }
          }
          committing = true;
          let mutated = false;
          try {
            assertExactF32Pose(actualAcceptedFeedback, last);
            mutated = true;
            restoreOrPoison(Jolt, system, slot.trialRecorder, poison);
            scene.vessel.previousPose = {
              position: { x: last[12], y: last[13], z: last[14] },
              orientation: { x: last[16], y: last[17], z: last[18], w: last[19] },
            };
            scene.vessel.pose = {
              position: { x: last[20], y: last[21], z: last[22] },
              orientation: { x: last[24], y: last[25], z: last[26], w: last[27] },
            };
            scene.vessel.linearVelocity = cloneVec3(finalSnapshot.linearVelocity);
            scene.vessel.angularVelocity = cloneVec3(finalSnapshot.angularVelocity);

            slot.status = 'committed';
            pendingPlan = null;
            releasePlan(slot);
            return finalSnapshot;
          } catch (error) {
            if (mutated) throw poison(error);
            throw error;
          } finally { committing = false; }
        },
        cancel() {
          assertUsable('cancel');
          if (committing) throw new Error('glass rigid frame cancel during commit');
          if (slot.status !== 'pending' || pendingPlan !== slot) {
            throw new Error('glass rigid frame cancel: plan not pending');
          }
          slot.status = 'cancelled';
          pendingPlan = null;
          releasePlan(slot);
        },
      });
      slot.plan = plan;
      trialRecorder = null;
      pendingPlan = slot;
      return plan;
    } catch (error) {
      if (trialActive && originalRecorder && !poisoned) {
        try {
          restoreOrPoison(Jolt, system, originalRecorder, poison);
        } catch (restoreError) {
          destroyQuiet(Jolt, originalRecorder);
          destroyQuiet(Jolt, trialRecorder);
          throw restoreError;
        }
      }
      destroyQuiet(Jolt, originalRecorder);
      destroyQuiet(Jolt, trialRecorder);
      if (poisoned) throw poisoned;
      throw error;
    } finally {
      preparing = false;
    }
  }

  function dispose() {
    if (disposed) return;
    if (committing) throw new Error('glass rigid frame dispose during commit');
    if (poisoned) {
      cancelPending(null);
      disposed = true;
      return;
    }
    if (preparing) throw new Error('glass rigid frame dispose during prepare');
    if (pendingPlan) {
      // Dispose may cancel a live uncommitted plan only.
      pendingPlan.plan.cancel();
    }
    disposed = true;
  }

  return Object.freeze({ prepare, dispose });
}
