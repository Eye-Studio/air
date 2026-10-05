import { createLiquidRigidFeedbackConsumer } from '../engine/physics/liquid-rigid-feedback.mjs';
import { applyGlassVesselControl } from '../engine/physics/glass-vessel-controls.mjs';

const vector = v => [v.GetX(), v.GetY(), v.GetZ()];
const rotate = ([x, y, z]) => [z, y, -x];
const cross = ([a, b, c], [x, y, z]) => [b*z-c*y, c*x-a*z, a*y-b*x];

export function assertFiniteJoltState(body) {
  const values = [...vector(body.GetLinearVelocity()), ...vector(body.GetAngularVelocity()),
    ...vector(body.GetCenterOfMassPosition())];
  if (!values.every(Number.isFinite)) throw Error('Nonfinite Jolt acceptance state');
}

/** An isolated real body for GPU-feedback acceptance, not authored glass geometry. */
export function createLiquidJoltAcceptanceFixture(Jolt, { createVesselBody = null, vessel = null } = {}) {
  const settings = new Jolt.JoltSettings(); settings.mMaxWorkerThreads = 0;
  const filter = new Jolt.ObjectLayerPairFilterTable(2); filter.EnableCollision(0, 1);
  const broad = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
  const staticLayer = new Jolt.BroadPhaseLayer(0), movingLayer = new Jolt.BroadPhaseLayer(1);
  broad.MapObjectToBroadPhaseLayer(0, staticLayer); broad.MapObjectToBroadPhaseLayer(1, movingLayer);
  settings.mObjectLayerPairFilter = filter;
  settings.mBroadPhaseLayerInterface = broad;
  settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(broad, 2, filter, 2);
  const world = new Jolt.JoltInterface(settings); Jolt.destroy(settings);
  const system = world.GetPhysicsSystem(), bodyInterface = system.GetBodyInterface();
  const zero = new Jolt.Vec3(0, 0, 0); system.SetGravity(zero); Jolt.destroy(zero);
  const origin = [2, 3, -4], mass = .2, radius = .04;
  let vesselHandle;
  let body;
  try {
  if (createVesselBody) {
    const authored = structuredClone(vessel);
    authored.pose = { position: { x: 2, y: 3.3, z: -4 },
      orientation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 } };
    vesselHandle = createVesselBody({ Jolt, bodyInterface, vessel: authored,
      objectLayer: 1, isStepping: () => false, bodyGeneration: 9 });
    body = vesselHandle.body;
    body.GetMotionProperties().SetLinearDamping(0);
    body.GetMotionProperties().SetAngularDamping(0);
  } else {
  const shape = new Jolt.SphereShape(radius);
  const position = new Jolt.RVec3(2, 3.3, -4), rotation = Jolt.Quat.prototype.sIdentity();
  const creation = new Jolt.BodyCreationSettings(shape, position, rotation, Jolt.EMotionType_Dynamic, 1);
  creation.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
  creation.mMassPropertiesOverride.mMass = mass;
  creation.mLinearDamping = 0; creation.mAngularDamping = 0;
  body = bodyInterface.CreateBody(creation); bodyInterface.AddBody(body.GetID(), Jolt.EActivation_Activate);
  Jolt.destroy(creation); Jolt.destroy(position); Jolt.destroy(rotation);
  // Shape was handed to the body/settings RefTarget; world disposal releases it.
  }
  } catch (error) {
    try { vesselHandle?.dispose(); }
    finally { Jolt.destroy(world); Jolt.destroy(staticLayer); Jolt.destroy(movingLayer); }
    throw error;
  }
  let live = true;
  return {
    verifyGrabControls() {
      if (!live || !vesselHandle) throw Error('hollow body required for control acceptance');
      const intent = { active: true, linearVelocity: { x: 0, y: .2, z: 0 },
        angularVelocity: { x: 1, y: 0, z: 0 } };
      const adapter = { Jolt, bodyInterface, vesselBody: vesselHandle, isStepping: () => false };
      applyGlassVesselControl(adapter, intent);
      const actual = vesselHandle.getSnapshot();
      for (const key of ['x', 'y', 'z']) {
        if (!Number.isFinite(actual.linearVelocity[key]) || !Number.isFinite(actual.angularVelocity[key])
          || Math.abs(actual.linearVelocity[key] - intent.linearVelocity[key]) > 1e-7
          || Math.abs(actual.angularVelocity[key] - intent.angularVelocity[key]) > 1e-7) {
          throw Error('actual Jolt bottom-origin grab velocity mismatch');
        }
      }
      applyGlassVesselControl(adapter, { active: false });
      const released = vesselHandle.getSnapshot();
      if (JSON.stringify(actual) !== JSON.stringify(released)) throw Error('release overwrote physical body velocity');
      return { bottomLinearVelocity: actual.linearVelocity, angularVelocity: actual.angularVelocity,
        releasePreservedState: true, bodyGeometry: 'hollow-glass-compound' };
    },
    applySnapshot(snapshot) {
      if (!live) throw Error('Jolt fixture disposed');
      const reset = new Jolt.Vec3(0, 0, 0);
      bodyInterface.SetLinearVelocity(body.GetID(), reset); bodyInterface.SetAngularVelocity(body.GetID(), reset);
      Jolt.destroy(reset);
      // Each case has a fresh GPU owner; these are fixture identities, not payload authority.
      const context = { body, bodyInterface, ownerGeneration: 7,
        bodyGeneration: 9, solverFrameGeneration: 5, isStepping: false };
      const consumer = createLiquidRigidFeedbackConsumer({ Jolt,
        ownerGeneration: context.ownerGeneration, bodyGeneration: context.bodyGeneration,
        solverFrameGeneration: context.solverFrameGeneration, firstFrameId: snapshot.frameId,
        frame: { origin, axes: [[0, 0, -1], [0, 1, 0], [1, 0, 0]] },
        getBodyContext: () => live ? context : null,
      });
      try {
        consumer.apply(snapshot);
        assertFiniteJoltState(body);
        const actualLinear = vector(body.GetLinearVelocity()), actualAngular = vector(body.GetAngularVelocity());
        const com = vector(body.GetCenterOfMassPosition()).map((v, k) => v - origin[k]);
        const center = [-com[2], com[1], com[0]];
        const lever = cross(center, snapshot.linear);
        const corrected = snapshot.angular.map((v, k) => v - lever[k]);
        const inverseMass = body.GetMotionProperties().GetInverseMass();
        const expectedLinear = rotate(snapshot.linear).map(v => v * (vesselHandle ? inverseMass : 1 / mass));
        let expectedAngular;
        if (vesselHandle) {
          const angularInput = new Jolt.Vec3(...rotate(corrected));
          const inertia = body.GetInverseInertia();
          const angularOutput = inertia.Multiply3x3(angularInput);
          expectedAngular = vector(angularOutput);
          Jolt.destroy(angularOutput); Jolt.destroy(inertia); Jolt.destroy(angularInput);
        } else expectedAngular = rotate(corrected).map(v => v / (.4 * mass * radius * radius));
        const linearError = Math.max(...actualLinear.map((v, k) => Math.abs(v - expectedLinear[k])));
        const angularError = Math.max(...actualAngular.map((v, k) => Math.abs(v - expectedAngular[k])));
        // Jolt's f32 SIMD inertia multiply need not round like the JS/f32 oracle.
        const linearTolerance = 1e-10 + 8 * 2 ** -23 * Math.max(...expectedLinear.map(Math.abs));
        const angularTolerance = 1e-8 + 8 * 2 ** -23 * Math.max(...expectedAngular.map(Math.abs));
        if (linearError > linearTolerance || angularError > angularTolerance)
          throw Error(`Jolt impulse mismatch ${linearError}/${angularError} (limits ${linearTolerance}/${angularTolerance})`);
        consumer.apply(snapshot);
        if (vector(body.GetLinearVelocity()).join() !== actualLinear.join()
          || vector(body.GetAngularVelocity()).join() !== actualAngular.join()) throw Error('Jolt duplicate applied twice');
        world.Step(1 / 120, 1);
        assertFiniteJoltState(body);
        return { accepted: snapshot.accepted, linearError, angularError, linearTolerance, angularTolerance, actualLinear, actualAngular,
          expectedLinear, expectedAngular, duplicateUnchanged: true, actualJoltStep: true,
          bodyGeometry: vesselHandle ? 'hollow-glass-compound' : 'sphere', inverseMass };
      } finally { consumer.dispose(); }
    },
    dispose() {
      if (!live) return; live = false;
      try {
        if (vesselHandle) vesselHandle.dispose();
        else { bodyInterface.RemoveBody(body.GetID()); bodyInterface.DestroyBody(body.GetID()); }
      } finally { Jolt.destroy(world); Jolt.destroy(staticLayer); Jolt.destroy(movingLayer); }
    },
  };
}
