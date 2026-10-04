import test from 'node:test';
import assert from 'node:assert/strict';
import { assertFiniteJoltState } from './liquid-jolt-browser-fixture.mjs';
import {
  createLiquidRigidFeedbackConsumer,
  LiquidRigidFeedbackConsumerAbi,
} from '../engine/physics/liquid-rigid-feedback.mjs';

const LAYER = 1;
const IDENTITY = Object.freeze({
  origin: [0, 0, 0],
  axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
});
const ROT90Z = Object.freeze({
  origin: [10, -2, 5],
  axes: [[0, 1, 0], [-1, 0, 0], [0, 0, 1]],
});

function snap(extra = {}) {
  return {
    frameId: 1,
    accepted: true,
    momentReference: LiquidRigidFeedbackConsumerAbi.MOMENT_REFERENCE,
    ownerGeneration: 1,
    bodyGeneration: 1,
    solverFrameGeneration: 1,
    linear: [0, 0, 0],
    angular: [0, 0, 0],
    ...extra,
  };
}

function setupWorld(Jolt) {
  const settings = new Jolt.JoltSettings();
  settings.mMaxWorkerThreads = 0;
  const objectFilter = new Jolt.ObjectLayerPairFilterTable(2);
  objectFilter.EnableCollision(0, LAYER);
  objectFilter.EnableCollision(LAYER, LAYER);
  const bp0 = new Jolt.BroadPhaseLayer(0);
  const bp1 = new Jolt.BroadPhaseLayer(1);
  const bpI = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
  bpI.MapObjectToBroadPhaseLayer(0, bp0);
  bpI.MapObjectToBroadPhaseLayer(LAYER, bp1);
  settings.mObjectLayerPairFilter = objectFilter;
  settings.mBroadPhaseLayerInterface = bpI;
  settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
    bpI, 2, objectFilter, 2
  );
  const jolt = new Jolt.JoltInterface(settings);
  Jolt.destroy(settings);
  const system = jolt.GetPhysicsSystem();
  const g = new Jolt.Vec3(0, 0, 0);
  system.SetGravity(g);
  Jolt.destroy(g);
  return { jolt, system, bodyInterface: system.GetBodyInterface() };
}

function addBox(Jolt, bi, x, y, z, mass = 2) {
  const half = new Jolt.Vec3(0.5, 0.5, 0.5);
  const shape = new Jolt.BoxShape(half);
  Jolt.destroy(half);
  const pos = new Jolt.RVec3(x, y, z);
  const rot = Jolt.Quat.prototype.sIdentity();
  const bcs = new Jolt.BodyCreationSettings(
    shape, pos, rot, Jolt.EMotionType_Dynamic, LAYER
  );
  bcs.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
  bcs.mMassPropertiesOverride.mMass = mass;
  bcs.mLinearDamping = 0;
  bcs.mAngularDamping = 0;
  bcs.mGravityFactor = 0;
  const body = bi.CreateBody(bcs);
  bi.AddBody(body.GetID(), Jolt.EActivation_Activate);
  Jolt.destroy(bcs);
  Jolt.destroy(pos);
  Jolt.destroy(rot);
  return body;
}

function vel(body) {
  const v = body.GetLinearVelocity();
  const w = body.GetAngularVelocity();
  return {
    v: [v.GetX(), v.GetY(), v.GetZ()],
    w: [w.GetX(), w.GetY(), w.GetZ()],
  };
}

function assertClose(a, b, tol, label) {
  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(a[i] - b[i]) <= tol, `${label}[${i}] ${a[i]} vs ${b[i]} tol=${tol}`);
  }
}

test('host guards: frame, chronology, gens, stepping, poison, dispose', () => {
  const fakeJolt = {
    Vec3: class {
      constructor(x, y, z) { this.x = x; this.y = y; this.z = z; }
    },
    destroy() {},
  };
  const live = {
    body: {
      GetID: () => 7,
      GetCenterOfMassPosition: () => ({ GetX: () => 0, GetY: () => 0, GetZ: () => 0 }),
      IsActive: () => true,
      IsDynamic: () => true,
    },
    bodyInterface: {
      AddImpulse() {},
      AddAngularImpulse() {},
      ActivateBody() {},
    },
    ownerGeneration: 1,
    bodyGeneration: 1,
    solverFrameGeneration: 1,
    isStepping: false,
  };
  let ctx = live;
  const consumer = createLiquidRigidFeedbackConsumer({
    Jolt: fakeJolt,
    ownerGeneration: 1,
    bodyGeneration: 1,
    solverFrameGeneration: 1,
    frame: IDENTITY,
    getBodyContext: () => ctx,
  });

  let ctxCalls = 0;
  const guarded = createLiquidRigidFeedbackConsumer({
    Jolt: fakeJolt, ownerGeneration: 1, bodyGeneration: 1, solverFrameGeneration: 1,
    frame: IDENTITY,
    getBodyContext: () => { ctxCalls += 1; return ctx; },
  });
  assert.equal(guarded.apply(snap({ accepted: false })), false);
  assert.equal(ctxCalls, 0, 'rejected frame skips body context');
  guarded.dispose();

  assert.equal(consumer.apply(snap({ accepted: false })), false);
  assert.equal(consumer.apply(snap({ accepted: false })), false, 'duplicate ignored');
  assert.throws(() => consumer.apply(snap({ frameId: 3, accepted: false })), /chronology/);
  assert.equal(consumer.apply(snap({ frameId: 2, accepted: false })), false);

  assert.throws(
    () => createLiquidRigidFeedbackConsumer({
      Jolt: fakeJolt, ownerGeneration: 1, bodyGeneration: 1, solverFrameGeneration: 1,
      frame: { origin: [0, 0, 0], axes: [[-1, 0, 0], [0, 1, 0], [0, 0, 1]] },
      getBodyContext: () => live,
    }),
    /right-handed|orthonormal/
  );
  assert.throws(
    () => createLiquidRigidFeedbackConsumer({
      Jolt: fakeJolt, ownerGeneration: 0, bodyGeneration: 1, solverFrameGeneration: 1,
      frame: IDENTITY, getBodyContext: () => live,
    }),
    /ownerGeneration/
  );
  assert.throws(
    () => consumer.apply(snap({
      frameId: 3, linear: [Number.NaN, 0, 0], angular: [0, 0, 0],
    })),
    /linear|finite|f32/
  );
  assert.throws(
    () => consumer.apply(snap({
      frameId: 3, linear: [0.1, 0, 0], angular: [0, 0, 0],
    })),
    /f32/
  );

  ctx = null;
  assert.throws(() => consumer.apply(snap({
    frameId: 3, linear: [1, 0, 0], angular: [0, 0, 0],
  })), /body context/);
  ctx = { ...live, bodyGeneration: 9 };
  assert.throws(() => consumer.apply(snap({
    frameId: 3, linear: [1, 0, 0], angular: [0, 0, 0],
  })), /replaced/);
  ctx = { ...live, isStepping: true };
  assert.throws(() => consumer.apply(snap({
    frameId: 3, linear: [1, 0, 0], angular: [0, 0, 0],
  })), /stepping/);
  assert.throws(() => consumer.apply(snap({
    frameId: 3, ownerGeneration: 2, linear: [1, 0, 0], angular: [0, 0, 0],
  })), /generation/);
  ctx = { ...live, isStepping: undefined };
  assert.throws(() => consumer.apply(snap({ frameId: 3, linear: [1, 0, 0] })), /stepping/);
  ctx = { ...live, body: { ...live.body, IsDynamic: () => false } };
  assert.throws(() => consumer.apply(snap({ frameId: 3, linear: [1, 0, 0] })), /dynamic/);
  ctx = { ...live, body: { ...live.body, GetCenterOfMassPosition: () =>
    ({ GetX: () => 4096, GetY: () => 0, GetZ: () => 0 }) } };
  assert.throws(() => consumer.apply(snap({ frameId: 3, linear: [0, Math.fround(1e38), 0] })), /overflow/);
  ctx = { ...live, body: { ...live.body, GetCenterOfMassPosition: () =>
    ({ GetX: () => NaN, GetY: () => 0, GetZ: () => 0 }) } };
  assert.throws(() => consumer.apply(snap({ frameId: 3, linear: [1, 0, 0] })), /center of mass/);

  ctx = {
    ...live,
    bodyInterface: {
      AddImpulse() {},
      AddAngularImpulse() { throw new Error('boom angular'); },
      ActivateBody() {},
    },
  };
  assert.throws(() => consumer.apply(snap({
    frameId: 3, linear: [1, 0, 0], angular: [0, 0, 0],
  })), /jolt fault|boom/);
  assert.throws(() => consumer.apply(snap({
    frameId: 4, accepted: false,
  })), /jolt fault|boom/);

  const c2 = createLiquidRigidFeedbackConsumer({
    Jolt: fakeJolt, ownerGeneration: 1, bodyGeneration: 1, solverFrameGeneration: 1,
    frame: IDENTITY, getBodyContext: () => live, firstFrameId: 5,
  });
  assert.equal(c2.apply(snap({ frameId: 5, accepted: false })), false);
  c2.dispose();
  assert.throws(() => c2.apply(snap({ frameId: 6, accepted: false })), /disposed/);
});

test('lifetime, exhaustion, mutation poisoning and browser finite-state gates', () => {
  const calls = [];
  const vector = () => ({ GetX: () => 0, GetY: () => 0, GetZ: () => 0 });
  const Jolt = { Vec3: class {}, destroy() {} };
  const context = { ownerGeneration: 1, bodyGeneration: 1, solverFrameGeneration: 1,
    isStepping: false, body: { IsDynamic: () => true, IsActive: () => true,
      GetID: () => 1, GetCenterOfMassPosition: vector },
    bodyInterface: { AddImpulse: () => calls.push('linear'),
      AddAngularImpulse: () => { calls.push('angular'); throw Error('partial'); } } };
  const make = (getBodyContext = () => context, extra = {}) => createLiquidRigidFeedbackConsumer({
    Jolt, ownerGeneration: 1, bodyGeneration: 1, solverFrameGeneration: 1,
    frame: IDENTITY, getBodyContext, ...extra });
  const exhausted = make(undefined, { firstFrameId: 0xffffffff });
  exhausted.apply(snap({ frameId: 0xffffffff, accepted: false }));
  assert.throws(() => exhausted.apply(snap({ accepted: false })), /chronology/);
  exhausted.dispose();

  let consumer;
  consumer = make(() => { consumer.dispose(); return context; });
  assert.throws(() => consumer.apply(snap({ linear: [1, 0, 0] })), /disposed/);
  assert.deepEqual(calls, []);
  consumer = make(() => { consumer.apply(snap()); return context; });
  assert.throws(() => consumer.apply(snap({ linear: [1, 0, 0] })), /reentr/i);
  assert.deepEqual(calls, []);
  consumer.dispose();

  const staleBody = new Proxy({}, { get() { throw Error('stale pointer touched'); } });
  consumer = make(() => ({ ...context, body: staleBody, bodyGeneration: 2 }));
  assert.throws(() => consumer.apply(snap({ linear: [1, 0, 0] })), /replaced/);
  consumer.dispose();
  consumer = make();
  assert.throws(() => consumer.apply(snap({ linear: [1, 0, 0] })), /partial/);
  assert.deepEqual(calls, ['linear', 'angular']);
  assert.throws(() => consumer.apply(snap({ linear: [1, 0, 0] })), /fault/);
  assert.deepEqual(calls, ['linear', 'angular'], 'poisoned retry cannot mutate again');
  consumer.dispose();

  const c = Math.SQRT1_2;
  consumer = make(undefined, { frame: { origin: [0, 0, 0],
    axes: [[c, c, 0], [-c, c, 0], [0, 0, 1]] } });
  const huge = Math.fround(3e38);
  assert.throws(() => consumer.apply(snap({ linear: [huge, huge, 0] })), /overflow/);
  assert.deepEqual(calls, ['linear', 'angular']);
  consumer.dispose();
  const finiteBody = { GetLinearVelocity: vector, GetAngularVelocity: vector,
    GetCenterOfMassPosition: vector };
  assert.doesNotThrow(() => assertFiniteJoltState(finiteBody));
  assert.throws(() => assertFiniteJoltState({ ...finiteBody, GetLinearVelocity: () =>
    ({ GetX: () => NaN, GetY: () => 0, GetZ: () => 0 }) }), /Nonfinite/);
});

test('real WASM: point vs COM+moment, rotated frame, pure couple', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  const world = setupWorld(Jolt);
  const bi = world.bodyInterface;
  const bodyA = addBox(Jolt, bi, 2, 3, 4);
  const bodyB = addBox(Jolt, bi, 2, 3, 4);
  const bodyC = addBox(Jolt, bi, 2, 3, 4);
  const bodyD = addBox(Jolt, bi, 1.5, 0, 0);

  const point = new Jolt.Vec3(2.5, 3, 4);
  const jPoint = new Jolt.Vec3(0, 1, 0);
  bi.AddImpulse(bodyA.GetID(), jPoint, point);
  Jolt.destroy(point);
  Jolt.destroy(jPoint);
  const ref = vel(bodyA);

  // Identity: J=(0,1,0), M0=point×J at (2.5,3,4) => (-4,0,2.5); K_COM=(0,0,0.5).
  const consumerB = createLiquidRigidFeedbackConsumer({
    Jolt,
    ownerGeneration: 1,
    bodyGeneration: 1,
    solverFrameGeneration: 1,
    frame: IDENTITY,
    getBodyContext: () => ({
      body: bodyB,
      bodyInterface: bi,
      ownerGeneration: 1,
      bodyGeneration: 1,
      solverFrameGeneration: 1,
      isStepping: false,
    }),
  });
  assert.equal(consumerB.apply(snap({
    linear: [0, 1, 0],
    angular: [-4, 0, 2.5],
  })), true);
  const gotB = vel(bodyB);
  assertClose(gotB.v, ref.v, 1e-5, 'identity linear');
  assertClose(gotB.w, ref.w, 1e-5, 'identity angular');
  // One persistent consumer must enforce history without relying on fixture resets.
  assert.equal(consumerB.apply(snap({ frameId: 2 })), false);
  assert.throws(() => consumerB.apply(snap({ frameId: 1 })), /chronology/);
  assert.throws(() => consumerB.apply(snap({ frameId: 3, bodyGeneration: 2 })), /generation/);
  assert.deepEqual(vel(bodyB), gotB, 'stale identity/history must not mutate live WASM body');

  // ROT90Z + origin: same world impulse as J_solver=(1,0,0), M0=(0,-1,-7.5).
  const consumerC = createLiquidRigidFeedbackConsumer({
    Jolt,
    ownerGeneration: 2,
    bodyGeneration: 2,
    solverFrameGeneration: 2,
    frame: ROT90Z,
    getBodyContext: () => ({
      body: bodyC,
      bodyInterface: bi,
      ownerGeneration: 2,
      bodyGeneration: 2,
      solverFrameGeneration: 2,
      isStepping: false,
    }),
  });
  assert.equal(consumerC.apply(snap({
    ownerGeneration: 2,
    bodyGeneration: 2,
    solverFrameGeneration: 2,
    linear: [1, 0, 0],
    angular: [0, -1, -7.5],
  })), true);
  const gotC = vel(bodyC);
  assertClose(gotC.v, ref.v, 1e-5, 'rotated linear');
  assertClose(gotC.w, ref.w, 1e-5, 'rotated angular');

  const consumerD = createLiquidRigidFeedbackConsumer({
    Jolt,
    ownerGeneration: 3,
    bodyGeneration: 3,
    solverFrameGeneration: 3,
    frame: { origin: [0, 0, 0], axes: IDENTITY.axes },
    getBodyContext: () => ({
      body: bodyD,
      bodyInterface: bi,
      ownerGeneration: 3,
      bodyGeneration: 3,
      solverFrameGeneration: 3,
      isStepping: false,
    }),
  });
  assert.equal(consumerD.apply(snap({
    ownerGeneration: 3,
    bodyGeneration: 3,
    solverFrameGeneration: 3,
    linear: [0, 0, 0],
    angular: [0, 0, Math.fround(1e-5)],
  })), true);
  const gotD = vel(bodyD);
  assertClose(gotD.v, [0, 0, 0], 1e-7, 'couple linear');
  assert.ok(Math.abs(gotD.w[2]) > 1e-8, `couple omega z ${gotD.w[2]}`);

  assert.equal(consumerD.apply(snap({
    frameId: 2,
    ownerGeneration: 3,
    bodyGeneration: 3,
    solverFrameGeneration: 3,
    accepted: false,
  })), false);
  const afterReject = vel(bodyD);
  assertClose(afterReject.v, gotD.v, 0, 'rejected v');
  assertClose(afterReject.w, gotD.w, 0, 'rejected w');

  bi.RemoveBody(bodyA.GetID()); bi.DestroyBody(bodyA.GetID());
  bi.RemoveBody(bodyB.GetID()); bi.DestroyBody(bodyB.GetID());
  bi.RemoveBody(bodyC.GetID()); bi.DestroyBody(bodyC.GetID());
  bi.RemoveBody(bodyD.GetID()); bi.DestroyBody(bodyD.GetID());
  Jolt.destroy(world.jolt);
});
