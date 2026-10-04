import { createLiquidRigidFeedbackConsumer } from '../engine/physics/liquid-rigid-feedback.mjs';

const vector = v => [v.GetX(), v.GetY(), v.GetZ()];
const rotate = ([x, y, z]) => [z, y, -x];
const cross = ([a, b, c], [x, y, z]) => [b*z-c*y, c*x-a*z, a*y-b*x];

export function assertFiniteJoltState(body) {
  const values = [...vector(body.GetLinearVelocity()), ...vector(body.GetAngularVelocity()),
    ...vector(body.GetCenterOfMassPosition())];
  if (!values.every(Number.isFinite)) throw Error('Nonfinite Jolt acceptance state');
}

/** An isolated real body for GPU-feedback acceptance, not authored glass geometry. */
export function createLiquidJoltAcceptanceFixture(Jolt) {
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
  const origin = [2, 3, -4], center = [0, .3, 0], mass = .2, radius = .04;
  const shape = new Jolt.SphereShape(radius);
  const position = new Jolt.RVec3(2, 3.3, -4), rotation = Jolt.Quat.prototype.sIdentity();
  const creation = new Jolt.BodyCreationSettings(shape, position, rotation, Jolt.EMotionType_Dynamic, 1);
  creation.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
  creation.mMassPropertiesOverride.mMass = mass;
  creation.mLinearDamping = 0; creation.mAngularDamping = 0;
  const body = bodyInterface.CreateBody(creation); bodyInterface.AddBody(body.GetID(), Jolt.EActivation_Activate);
  Jolt.destroy(creation); Jolt.destroy(position); Jolt.destroy(rotation);
  // Shape was handed to the body/settings RefTarget; world disposal releases it.
  let live = true;
  return {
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
        const lever = cross(center, snapshot.linear);
        const corrected = snapshot.angular.map((v, k) => v - lever[k]);
        const expectedLinear = rotate(snapshot.linear).map(v => v / mass);
        const expectedAngular = rotate(corrected).map(v => v / (.4 * mass * radius * radius));
        const linearError = Math.max(...actualLinear.map((v, k) => Math.abs(v - expectedLinear[k])));
        const angularError = Math.max(...actualAngular.map((v, k) => Math.abs(v - expectedAngular[k])));
        if (linearError > 1e-10 || angularError > 1e-8) throw Error(`Jolt impulse mismatch ${linearError}/${angularError}`);
        consumer.apply(snapshot);
        if (vector(body.GetLinearVelocity()).join() !== actualLinear.join()
          || vector(body.GetAngularVelocity()).join() !== actualAngular.join()) throw Error('Jolt duplicate applied twice');
        world.Step(1 / 120, 1);
        assertFiniteJoltState(body);
        return { accepted: snapshot.accepted, linearError, angularError, actualLinear, actualAngular,
          expectedLinear, expectedAngular, duplicateUnchanged: true, actualJoltStep: true };
      } finally { consumer.dispose(); }
    },
    dispose() {
      if (!live) return; live = false;
      bodyInterface.RemoveBody(body.GetID()); bodyInterface.DestroyBody(body.GetID());
      Jolt.destroy(world); Jolt.destroy(staticLayer); Jolt.destroy(movingLayer);
    },
  };
}
