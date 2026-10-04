import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel } from '../engine/water/vessel.mjs';
import { createGlassVesselBody } from '../engine/physics/glass-vessel-body.mjs';
import { createLiquidJoltAcceptanceFixture } from './liquid-jolt-browser-fixture.mjs';

const LAYER_STATIC = 0;
const LAYER_DYNAMIC = 1;

function setupWorld(Jolt, { gravityY = 0 } = {}) {
  const settings = new Jolt.JoltSettings();
  settings.mMaxWorkerThreads = 0;
  const objectFilter = new Jolt.ObjectLayerPairFilterTable(2);
  objectFilter.EnableCollision(LAYER_STATIC, LAYER_DYNAMIC);
  objectFilter.EnableCollision(LAYER_DYNAMIC, LAYER_DYNAMIC);
  const bp0 = new Jolt.BroadPhaseLayer(0);
  const bp1 = new Jolt.BroadPhaseLayer(1);
  const bpI = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
  bpI.MapObjectToBroadPhaseLayer(LAYER_STATIC, bp0);
  bpI.MapObjectToBroadPhaseLayer(LAYER_DYNAMIC, bp1);
  settings.mObjectLayerPairFilter = objectFilter;
  settings.mBroadPhaseLayerInterface = bpI;
  settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
    bpI, 2, objectFilter, 2,
  );
  const jolt = new Jolt.JoltInterface(settings);
  Jolt.destroy(settings);
  const system = jolt.GetPhysicsSystem();
  const g = new Jolt.Vec3(0, gravityY, 0);
  system.SetGravity(g);
  Jolt.destroy(g);
  return { jolt, system, bodyInterface: system.GetBodyInterface(), dispose() {
    Jolt.destroy(jolt); Jolt.destroy(bp0); Jolt.destroy(bp1);
  } };
}

function addProbeSphere(Jolt, bi, x, y, z, {
  radius = 0.006,
  mass = 0.02,
  vx = 0,
  vy = 0,
  vz = 0,
} = {}) {
  const shape = new Jolt.SphereShape(radius);
  const pos = new Jolt.RVec3(x, y, z);
  const rot = new Jolt.Quat(0, 0, 0, 1);
  const bcs = new Jolt.BodyCreationSettings(
    shape, pos, rot, Jolt.EMotionType_Dynamic, LAYER_DYNAMIC,
  );
  bcs.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
  bcs.mMassPropertiesOverride.mMass = mass;
  bcs.mRestitution = 0;
  bcs.mFriction = 0;
  bcs.mLinearDamping = 0;
  bcs.mAngularDamping = 0;
  bcs.mMotionQuality = Jolt.EMotionQuality_LinearCast;
  const body = bi.CreateBody(bcs);
  bi.AddBody(body.GetID(), Jolt.EActivation_Activate);
  if (vx || vy || vz) {
    const vel = new Jolt.Vec3(vx, vy, vz);
    bi.SetLinearVelocity(body.GetID(), vel);
    Jolt.destroy(vel);
  }
  Jolt.destroy(bcs);
  Jolt.destroy(pos);
  Jolt.destroy(rot);
  return body;
}

function destroyBody(Jolt, bi, body) {
  bi.RemoveBody(body.GetID());
  bi.DestroyBody(body.GetID());
}

test('invalid preflight rejects nonsensical authoring inputs', () => {
  const fakeJolt = { StaticCompoundShapeSettings: class {}, destroy() {} };
  const bi = { CreateBody() { return null; } };
  const vessel = createGlassVessel();
  const base = {
    Jolt: fakeJolt,
    bodyInterface: bi,
    vessel,
    objectLayer: LAYER_DYNAMIC,
    isStepping: () => false,
  };
  assert.throws(() => createGlassVesselBody({ ...base, segments: 8 }), /segments/);
  assert.throws(() => createGlassVesselBody({ ...base, segments: 200 }), /segments/);
  assert.throws(() => createGlassVesselBody({ ...base, densityKgM3: 0 }), /density/);
  assert.throws(() => createGlassVesselBody({ ...base, densityKgM3: -1 }), /density/);
  assert.throws(() => createGlassVesselBody({ ...base, bodyGeneration: 0 }), /bodyGeneration/);
  assert.throws(() => createGlassVesselBody({ ...base, objectLayer: -1 }), /objectLayer/);
  assert.throws(() => createGlassVesselBody({ ...base, objectLayer: 65536 }), /objectLayer/);
  assert.throws(() => createGlassVesselBody({ ...base, densityKgM3: 1e100 }), /mass/);
  assert.throws(() => createGlassVesselBody({ ...base,
    vessel: { ...vessel, outerRadius: vessel.innerRadius + 1e-12 } }), /f32/);
  assert.throws(() => createGlassVesselBody({ ...base,
    vessel: { ...vessel, pose: { ...vessel.pose, orientation: { x: 0, y: 0, z: 0, w: 2 } } } }), /normalized/);
  assert.throws(() => createGlassVesselBody({ ...base, isStepping: () => true }), /isStepping/);
  assert.throws(() => createGlassVesselBody({ ...base, isStepping: null }), /isStepping/);
  assert.throws(
    () => createGlassVesselBody({
      ...base,
      vessel: createGlassVessel({ position: { x: 5000, y: 0, z: 0 } }),
    }),
    /4096/,
  );
  assert.throws(
    () => createGlassVesselBody({
      ...base,
      vessel: createGlassVessel({ orientation: { x: 0, y: 0, z: 0, w: 0 } }),
    }),
    /orientation|norm/,
  );
  assert.throws(
    () => createGlassVesselBody({
      ...base,
      vessel: { ...vessel, kind: 'solid-cylinder' },
    }),
    /kind/,
  );
});

test('real WASM: hollow mouth/bottom/side contacts, mass, pose, lifecycle', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  const world = setupWorld(Jolt, { gravityY: -9.81 });
  const bi = world.bodyInterface;
  let stepping = false;
  const isStepping = () => stepping;

  const vessel = createGlassVessel({
    position: { x: 0.5, y: 1.0, z: -0.25 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
  });
  const authored = createGlassVesselBody({
    Jolt,
    bodyInterface: bi,
    vessel,
    objectLayer: LAYER_DYNAMIC,
    isStepping,
    segments: 64,
    densityKgM3: 2500,
    bodyGeneration: 7,
  });

  assert.equal(authored.bodyGeneration, 7);
  assert.ok(authored.body.IsDynamic(), 'authored motion type is Dynamic');
  assert.equal(authored.geometry.kind, 'hollow-cylinder-compound');
  assert.equal(authored.geometry.segments, 64);
  assert.equal(authored.geometry.childCount, 65);
  assert.equal(authored.geometry.verticesPerWallSector, 8);
  assert.equal(authored.geometry.openTop, true);
  assert.equal(authored.geometry.cavity, true);
  assert.equal(authored.geometry.bottomShape, 'cylinder');
  assert.ok(authored.geometry.massKg > 0.2 && authored.geometry.massKg < 0.4);
  assert.ok(
    Math.abs(authored.geometry.facetedVolumeM3 - authored.geometry.analyticVolumeM3)
      / authored.geometry.analyticVolumeM3 < 0.01,
  );
  assert.deepEqual(authored.geometry.localBounds.min, { x: -vessel.outerRadius, y: 0, z: -vessel.outerRadius });
  assert.deepEqual(authored.geometry.localBounds.max, {
    x: vessel.outerRadius, y: vessel.height, z: vessel.outerRadius,
  });

  const invMass = authored.body.GetMotionProperties().GetInverseMass();
  assert.ok(invMass > 0 && Number.isFinite(invMass));
  const mass = 1 / invMass;
  assert.ok(Math.abs(mass - authored.geometry.massKg) / authored.geometry.massKg < 0.02,
    `mass ${mass} vs geometry ${authored.geometry.massKg}`);

  const snap0 = authored.getSnapshot();
  assert.equal(snap0.bodyGeneration, 7);
  assert.ok(Math.abs(snap0.position.x - 0.5) < 1e-5);
  assert.ok(Math.abs(snap0.position.y - 1.0) < 1e-5);
  assert.ok(Math.abs(snap0.position.z + 0.25) < 1e-5);
  assert.ok(snap0.centerOfMass.y > snap0.position.y + 0.02);
  assert.ok(Math.hypot(
    snap0.centerOfMass.x - snap0.position.x,
    snap0.centerOfMass.z - snap0.position.z,
  ) < 1e-3);

  // Dynamic vessel contacts a static floor (proves moving compound, not a fixture sphere).
  const half = new Jolt.Vec3(2, 0.05, 2);
  const floorShape = new Jolt.BoxShape(half);
  Jolt.destroy(half);
  const floorPos = new Jolt.RVec3(0.5, 0.8, -0.25);
  const floorRot = new Jolt.Quat(0, 0, 0, 1);
  const floorBcs = new Jolt.BodyCreationSettings(
    floorShape, floorPos, floorRot, Jolt.EMotionType_Static, LAYER_STATIC,
  );
  const floor = bi.CreateBody(floorBcs);
  bi.AddBody(floor.GetID(), Jolt.EActivation_DontActivate);
  Jolt.destroy(floorBcs);
  Jolt.destroy(floorPos);
  Jolt.destroy(floorRot);
  world.system.OptimizeBroadPhase();
  stepping = true;
  for (let i = 0; i < 180; i++) world.jolt.Step(1 / 120, 2);
  stepping = false;
  const restY = authored.body.GetPosition().GetY();
  assert.ok(restY > 0.84 && restY < 0.92, `dynamic vessel floor rest y=${restY}`);
  destroyBody(Jolt, bi, floor);

  // Re-seat and pin for hollow probes (kinematic cup; authored body stays the same).
  const reseat = new Jolt.RVec3(0.5, 1.0, -0.25);
  bi.SetPosition(authored.body.GetID(), reseat, Jolt.EActivation_Activate);
  Jolt.destroy(reseat);
  bi.SetMotionType(authored.body.GetID(), Jolt.EMotionType_Kinematic, Jolt.EActivation_Activate);
  const zero = new Jolt.Vec3(0, 0, 0);
  bi.SetLinearVelocity(authored.body.GetID(), zero);
  bi.SetAngularVelocity(authored.body.GetID(), zero);
  Jolt.destroy(zero);
  world.system.OptimizeBroadPhase();

  // Mouth center falls through open top; bottom catches.
  const mouth = addProbeSphere(Jolt, bi,
    vessel.pose.position.x,
    vessel.pose.position.y + vessel.height + 0.03,
    vessel.pose.position.z);
  stepping = true;
  for (let i = 0; i < 240; i++) world.jolt.Step(1 / 120, 2);
  stepping = false;
  const mouthY = mouth.GetPosition().GetY() - vessel.pose.position.y;
  assert.ok(mouthY > vessel.bottomThickness - 0.002 && mouthY < 0.02,
    `mouth local y=${mouthY} should rest on bottom`);
  assert.ok(Math.hypot(
    mouth.GetPosition().GetX() - vessel.pose.position.x,
    mouth.GetPosition().GetZ() - vessel.pose.position.z,
  ) < 0.015, 'mouth stays near axis');
  destroyBody(Jolt, bi, mouth);

  // Side blocks from inside and outside (gravity off for radial clarity).
  const g0 = new Jolt.Vec3(0, 0, 0);
  world.system.SetGravity(g0);
  Jolt.destroy(g0);
  const inner = addProbeSphere(Jolt, bi,
    vessel.pose.position.x + 0.01,
    vessel.pose.position.y + 0.06,
    vessel.pose.position.z,
    { vx: 0.45 });
  const outer = addProbeSphere(Jolt, bi,
    vessel.pose.position.x + 0.08,
    vessel.pose.position.y + 0.06,
    vessel.pose.position.z,
    { vx: -0.45 });
  stepping = true;
  for (let i = 0; i < 300; i++) world.jolt.Step(1 / 120, 2);
  stepping = false;
  const innerR = Math.hypot(
    inner.GetPosition().GetX() - vessel.pose.position.x,
    inner.GetPosition().GetZ() - vessel.pose.position.z,
  );
  const outerR = Math.hypot(
    outer.GetPosition().GetX() - vessel.pose.position.x,
    outer.GetPosition().GetZ() - vessel.pose.position.z,
  );
  assert.ok(innerR < vessel.innerRadius - 0.002, `inner blocked r=${innerR}`);
  assert.ok(outerR > vessel.outerRadius + 0.002, `outer blocked r=${outerR}`);
  destroyBody(Jolt, bi, inner);
  destroyBody(Jolt, bi, outer);

  // Bottom linear velocity = COM vel + ω × (bottom − COM), non-identity pose.
  // 90° about Z: (x,y,z) → (−y,x,z)
  const vesselTilt = createGlassVessel({
    position: { x: 2, y: 3, z: 4 },
    orientation: { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 },
  });
  const handleTilt = createGlassVesselBody({
    Jolt,
    bodyInterface: bi,
    vessel: vesselTilt,
    objectLayer: LAYER_DYNAMIC,
    isStepping,
    segments: 32,
    densityKgM3: 2500,
    bodyGeneration: 3,
  });
  bi.SetGravityFactor(handleTilt.body.GetID(), 0);
  assert.ok(handleTilt.body.IsDynamic());
  const vComSet = new Jolt.Vec3(0.1, -0.2, 0.05);
  const wSet = new Jolt.Vec3(0, 0, 1.25);
  bi.SetLinearVelocity(handleTilt.body.GetID(), vComSet);
  bi.SetAngularVelocity(handleTilt.body.GetID(), wSet);
  Jolt.destroy(vComSet);
  Jolt.destroy(wSet);
  const snap = handleTilt.getSnapshot();
  assert.equal(snap.bodyGeneration, 3);
  const r = {
    x: snap.position.x - snap.centerOfMass.x,
    y: snap.position.y - snap.centerOfMass.y,
    z: snap.position.z - snap.centerOfMass.z,
  };
  const omega = snap.angularVelocity;
  // Snapshot linearVelocity is at the bottom origin; recover COM vel.
  const comVel = {
    x: snap.linearVelocity.x - (omega.y * r.z - omega.z * r.y),
    y: snap.linearVelocity.y - (omega.z * r.x - omega.x * r.z),
    z: snap.linearVelocity.z - (omega.x * r.y - omega.y * r.x),
  };
  assert.ok(Math.abs(comVel.x - 0.1) < 1e-4, `comVel.x ${comVel.x}`);
  assert.ok(Math.abs(comVel.y + 0.2) < 1e-4, `comVel.y ${comVel.y}`);
  assert.ok(Math.abs(comVel.z - 0.05) < 1e-4, `comVel.z ${comVel.z}`);
  const expectedBottom = {
    x: 0.1 + (omega.y * r.z - omega.z * r.y),
    y: -0.2 + (omega.z * r.x - omega.x * r.z),
    z: 0.05 + (omega.x * r.y - omega.y * r.x),
  };
  assert.ok(Math.abs(snap.linearVelocity.x - expectedBottom.x) < 1e-4);
  assert.ok(Math.abs(snap.linearVelocity.y - expectedBottom.y) < 1e-4);
  assert.ok(Math.abs(snap.linearVelocity.z - expectedBottom.z) < 1e-4);
  assert.ok(Math.abs(snap.position.x - 2) < 1e-4);
  assert.ok(Math.abs(snap.position.y - 3) < 1e-4);
  assert.ok(Math.abs(snap.position.z - 4) < 1e-4);
  assert.ok(Math.abs(Math.abs(snap.orientation.z) - Math.SQRT1_2) < 1e-4);

  // Lifecycle / idempotent dispose; stepping gate.
  stepping = true;
  assert.throws(() => handleTilt.dispose(), /isStepping/);
  stepping = false;
  handleTilt.dispose();
  handleTilt.dispose();
  assert.throws(() => handleTilt.getSnapshot(), /disposed/);

  stepping = true;
  assert.throws(() => authored.dispose(), /isStepping/);
  stepping = false;
  authored.dispose();
  authored.dispose();

  world.dispose();
});

test('real WASM native-null allocation and retryable detached-body cleanup', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  const world = setupWorld(Jolt), bi = world.bodyInterface;
  let removals = 0, destroys = 0, failDestroy = true;
  const adapter = { CreateBody: s => bi.CreateBody(s), AddBody: (...a) => bi.AddBody(...a),
    RemoveBody: id => { removals++; bi.RemoveBody(id); },
    DestroyBody: id => { destroys++; if (failDestroy) { failDestroy = false; throw Error('injected cleanup'); } bi.DestroyBody(id); } };
  const options = { Jolt, bodyInterface: adapter, vessel: createGlassVessel(),
    objectLayer: 1, isStepping: () => false };
  try {
    assert.throws(() => createGlassVesselBody({ ...options, bodyInterface: {
      ...adapter, CreateBody: () => Jolt.wrapPointer(0, Jolt.Body),
      AddBody: () => { throw Error('native-null body touched'); } } }), /CreateBody failed/);
    const handle = createGlassVesselBody(options);
    assert.throws(() => handle.dispose(), /injected cleanup/);
    assert.throws(() => handle.getSnapshot(), /disposed/);
    handle.dispose(); handle.dispose();
    assert.equal(removals, 1); assert.equal(destroys, 2);
  } finally { world.dispose(); }
  const freed = [];
  const trackedJolt = { ...Jolt, destroy: value => { freed.push(value); Jolt.destroy(value); } };
  assert.throws(() => createLiquidJoltAcceptanceFixture(trackedJolt, {
    vessel: createGlassVessel(), createVesselBody: () => { throw Error('initialization fault'); } }), /initialization fault/);
  assert.equal(freed.filter(v => v instanceof Jolt.JoltInterface).length, 1);
  const fixture = createLiquidJoltAcceptanceFixture(trackedJolt, { vessel: createGlassVessel(),
    createVesselBody: () => ({ body: { GetMotionProperties: () => ({ SetLinearDamping() {}, SetAngularDamping() {} }) },
      dispose() { throw Error('teardown fault'); } }) });
  assert.throws(() => fixture.dispose(), /teardown fault/);
  assert.equal(freed.filter(v => v instanceof Jolt.JoltInterface).length, 2);
});
