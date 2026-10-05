import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel } from '../engine/water/vessel.mjs';
import { createGlassVesselBody } from '../engine/physics/glass-vessel-body.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createGlassRigidFramePlanner } from '../engine/game/glass-rigid-frame.mjs';

test('packet mutation, feedback reentry and partial scene publication fail safely', async () => {
  await withPlanner(({ planner, scene }) => {
    const plan = planner.prepare({ active: false }, 1 / 120);
    const good = feedbackFromPacket(plan.packets.at(-1));
    plan.packets[0][3] *= 2;
    assert.throws(() => plan.commit(good), /packet mutated/);
    plan.cancel();
    const clean = planner.prepare({ active: false }, 1 / 120);
    const actual = feedbackFromPacket(clean.packets.at(-1));
    assert.throws(() => clean.commit({ get position() { clean.commit(actual); return actual.position; },
      orientation: actual.orientation }), /reentry/);
    Object.defineProperty(scene.vessel, 'pose', { writable: false });
    assert.throws(() => clean.commit(actual), /poisoned/);
    assert.throws(() => clean.cancel(), /poisoned/);
    assert.throws(() => planner.prepare({ active: false }, 1 / 120), /poisoned/);
  });
});

test('collider geometry and foreign-world body provenance reject before any step', async () => {
  await withPlanner(({ Jolt, world, scene, vesselBody, planner, isStepping, setStepping }) => {
    const other = setupWorld(Jolt);
    const base = { Jolt, world: world.jolt, scene, vesselBody,
      bodyInterface: world.bodyInterface, isStepping, setStepping };
    try {
      assert.throws(() => createGlassRigidFramePlanner({ ...base, world: other.jolt }), /provenance/);
      const badScene = { ...scene, vessel: { ...scene.vessel, innerRadius: .02 } };
      assert.throws(() => createGlassRigidFramePlanner({ ...base, scene: badScene }), /geometry/);
      const original = scene.vessel.innerRadius;
      scene.vessel.innerRadius *= .5;
      assert.throws(() => planner.prepare({ active: false }, 1 / 120), /geometry/);
      scene.vessel.innerRadius = original;
    } finally { other.dispose(); }
  });
});

const LAYER_STATIC = 0;
const LAYER_DYNAMIC = 1;

/** Small real-WASM world helper (dedicated ownership for SaveState/RestoreState). */
function setupWorld(Jolt, { gravityY = -9.81 } = {}) {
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
  return {
    jolt,
    system,
    bodyInterface: system.GetBodyInterface(),
    dispose() {
      Jolt.destroy(jolt);
      Jolt.destroy(bp0);
      Jolt.destroy(bp1);
    },
  };
}

function addStaticFloor(Jolt, bi, { x = 0, y = 0, z = 0, halfY = 0.05 } = {}) {
  const half = new Jolt.Vec3(2, halfY, 2);
  const shape = new Jolt.BoxShape(half);
  Jolt.destroy(half);
  const pos = new Jolt.RVec3(x, y, z);
  const rot = new Jolt.Quat(0, 0, 0, 1);
  const bcs = new Jolt.BodyCreationSettings(shape, pos, rot, Jolt.EMotionType_Static, LAYER_STATIC);
  const body = bi.CreateBody(bcs);
  bi.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
  Jolt.destroy(bcs);
  Jolt.destroy(pos);
  Jolt.destroy(rot);
  return body;
}

function bodyStateKey(snap) {
  return JSON.stringify({
    p: snap.position, o: snap.orientation,
    v: snap.linearVelocity, w: snap.angularVelocity,
  });
}

function feedbackFromPacket(packet) {
  return {
    position: { x: packet[20], y: packet[21], z: packet[22] },
    orientation: { x: packet[24], y: packet[25], z: packet[26], w: packet[27] },
  };
}

function syncScenePoseFromBody(scene, snap) {
  scene.vessel.pose = {
    position: { ...snap.position },
    orientation: { ...snap.orientation },
  };
  scene.vessel.previousPose = {
    position: { ...snap.position },
    orientation: { ...snap.orientation },
  };
}

async function withPlanner(run, { gravityY = -9.81, floor = true, position = { x: 0, y: 0.5, z: 0 } } = {}) {
  const Jolt = await (await import('jolt-physics')).default();
  const world = setupWorld(Jolt, { gravityY });
  let stepping = false;
  const isStepping = () => stepping;
  const setStepping = (v) => { stepping = !!v; };
  const scene = createGlassLiquidScene();
  scene.vessel.pose = {
    position: { ...position },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
  };
  scene.vessel.previousPose = {
    position: { ...position },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
  };
  if (floor) addStaticFloor(Jolt, world.bodyInterface, { x: position.x, y: 0, z: position.z });
  const vesselBody = createGlassVesselBody({
    Jolt,
    bodyInterface: world.bodyInterface,
    vessel: createGlassVessel({
      position,
      orientation: { x: 0, y: 0, z: 0, w: 1 },
    }),
    objectLayer: LAYER_DYNAMIC,
    isStepping,
    segments: 32,
  });
  world.system.OptimizeBroadPhase();
  syncScenePoseFromBody(scene, vesselBody.getSnapshot());
  const planner = createGlassRigidFramePlanner({
    Jolt,
    world: world.jolt,
    scene,
    vesselBody,
    bodyInterface: world.bodyInterface,
    isStepping,
    setStepping,
  });
  try {
    return await run({ Jolt, world, scene, vesselBody, planner, isStepping, setStepping });
  } finally {
    try { planner.dispose(); } catch (_) { /* poisoned/disposed */ }
    try { vesselBody.dispose(); } catch (_) { /* ignore */ }
    world.dispose();
  }
}

test('grab supports actual body weight while hold/lift remain dynamic and release restores falling', async () => {
  await withPlanner(({ scene, vesselBody, planner }) => {
    const hold = { active: true, linearVelocity: { x: 0, y: 0, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 } };
    const initialY = scene.vessel.pose.position.y;
    for (let i = 0; i < 60; i++) {
      const step = planner.prepare(hold, scene.fixedStep);
      step.commit(feedbackFromPacket(step.packets.at(-1)));
    }
    assert.ok(Math.abs(scene.vessel.pose.position.y - initialY) < 1e-5, 'held body must not drift under gravity');
    const liftY = scene.vessel.pose.position.y;
    for (let i = 0; i < 90; i++) {
      const step = planner.prepare({ ...hold, linearVelocity: { x: 0, y: .12, z: 0 } }, scene.fixedStep);
      step.commit(feedbackFromPacket(step.packets.at(-1)));
    }
    assert.ok(Math.abs(scene.vessel.pose.position.y - liftY - .09) < 1e-4, 'requested0.12m/s for0.75s');
    const release = planner.prepare({ active: false }, scene.fixedStep);
    release.commit(feedbackFromPacket(release.packets.at(-1)));
    assert.ok(vesselBody.getSnapshot().linearVelocity.y < .05, 'released body experiences ordinary gravity');
  }, { floor: false });
});

test('non-default world gravity is shared by hand support and liquid motion packet', async () => {
  await withPlanner(({ scene, planner }) => {
    const step = planner.prepare({ active: true, linearVelocity: { x: 0, y: 0, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 } }, scene.fixedStep);
    assert.deepEqual(Array.from(step.packets[0].slice(0, 3)), [0, -3, 0]);
    step.commit(feedbackFromPacket(step.packets[0]));
    assert.ok(Math.abs(scene.vessel.pose.position.y - .5) < 1e-6);
  }, { gravityY: -3, floor: false });
});

test('prepare/cancel leave body and scene unchanged; overlap and dt guards', async () => {
  await withPlanner(({ scene, vesselBody, planner }) => {
    const before = bodyStateKey(vesselBody.getSnapshot());
    const sceneBefore = JSON.stringify(scene.vessel.pose);
    const intent = {
      active: true,
      linearVelocity: { x: 0, y: 0.1, z: 0 },
      angularVelocity: { x: 0, y: 0.2, z: 0 },
    };
    const plan = planner.prepare(intent, 1 / 120);
    assert.ok(Array.isArray(plan.packets) && plan.packets.length === 1);
    assert.ok(plan.finalSnapshot);
    assert.equal(bodyStateKey(vesselBody.getSnapshot()), before);
    assert.equal(JSON.stringify(scene.vessel.pose), sceneBefore);
    assert.throws(() => planner.prepare(intent, 1 / 120), /overlap|pending/);
    plan.cancel();
    assert.equal(bodyStateKey(vesselBody.getSnapshot()), before);
    assert.equal(JSON.stringify(scene.vessel.pose), sceneBefore);
    assert.throws(() => plan.cancel(), /not pending/);
    assert.throws(() => plan.commit(feedbackFromPacket(plan.packets[0])), /not pending/);
    assert.throws(() => planner.prepare(intent, 0), /substeps|positive/);
    assert.throws(() => planner.prepare(intent, -1), /substeps|positive/);
    assert.throws(() => planner.prepare(intent, (1 / 120) * 17), /substeps|positive/);
  });
});

test('feedback reject leaves world original; matching commit publishes once', async () => {
  await withPlanner(({ scene, vesselBody, planner }) => {
    const before = bodyStateKey(vesselBody.getSnapshot());
    const intent = {
      active: true,
      linearVelocity: { x: 0.05, y: 0, z: 0 },
      angularVelocity: { x: 0, y: 0.4, z: 0 },
    };
    const plan = planner.prepare(intent, 2 / 120);
    assert.equal(plan.packets.length, 2);
    const last = plan.packets[1];
    assert.equal(plan.packets[1][12], plan.packets[0][20]);
    assert.equal(plan.packets[1][13], plan.packets[0][21]);
    assert.equal(plan.packets[1][14], plan.packets[0][22]);
    assert.throws(() => plan.commit({
      position: { x: last[20] + 1, y: last[21], z: last[22] },
      orientation: { x: last[24], y: last[25], z: last[26], w: last[27] },
    }), /exact f32|feedback/);
    assert.equal(bodyStateKey(vesselBody.getSnapshot()), before);
    assert.notEqual(scene.vessel.pose.position.x, last[20]);
    plan.cancel();

    const plan2 = planner.prepare(intent, 2 / 120);
    const fb = feedbackFromPacket(plan2.packets[plan2.packets.length - 1]);
    const snap = plan2.commit(fb);
    assert.ok(snap);
    assert.equal(scene.vessel.pose.position.x, fb.position.x);
    assert.equal(scene.vessel.pose.position.y, fb.position.y);
    assert.equal(scene.vessel.pose.position.z, fb.position.z);
    assert.equal(scene.vessel.pose.orientation.x, fb.orientation.x);
    assert.equal(scene.vessel.pose.orientation.y, fb.orientation.y);
    assert.equal(scene.vessel.pose.orientation.z, fb.orientation.z);
    assert.equal(scene.vessel.pose.orientation.w, fb.orientation.w);
    assert.equal(scene.vessel.previousPose.position.x, plan2.packets.at(-1)[12]);
    assert.throws(() => plan2.commit(fb), /not pending/);
    const after = vesselBody.getSnapshot();
    assert.ok(Math.abs(after.position.x - fb.position.x) < 1e-5);
    assert.ok(Math.abs(after.position.y - fb.position.y) < 1e-5);
  });
});

test('actual gravity floor rest and grab pose continuity', async () => {
  await withPlanner(({ scene, vesselBody, planner }) => {
    // Drop under gravity toward the floor without grab forces.
    const idle = { active: false, linearVelocity: { x: 0, y: 0, z: 0 }, angularVelocity: { x: 0, y: 0, z: 0 } };
    let y = vesselBody.getSnapshot().position.y;
    for (let frame = 0; frame < 40; frame++) {
      const plan = planner.prepare(idle, 1 / 120);
      const fb = feedbackFromPacket(plan.packets[0]);
      plan.commit(fb);
      y = vesselBody.getSnapshot().position.y;
    }
    assert.ok(y > 0.03 && y < 0.15, `floor rest y=${y}`);

    const grab = {
      active: true,
      linearVelocity: { x: 0, y: 0.15, z: 0 },
      angularVelocity: { x: 0.3, y: 0, z: 0 },
    };
    const plan = planner.prepare(grab, 3 / 120);
    assert.equal(plan.packets.length, 3);
    for (let i = 1; i < plan.packets.length; i++) {
      const prev = plan.packets[i - 1];
      const cur = plan.packets[i];
      assert.equal(cur[12], prev[20]);
      assert.equal(cur[13], prev[21]);
      assert.equal(cur[14], prev[22]);
      const same = [0, 1, 2, 3].every(k => cur[16 + k] === prev[24 + k]);
      const opposite = [0, 1, 2, 3].every(k => cur[16 + k] === -prev[24 + k]);
      assert.ok(same || opposite, 'quaternion continuity');
      // GPU raw previous words come from the prior packet end (exact f32 copy).
      assert.ok(same, 'committed previous quaternion words match prior end');
    }
    const fb = feedbackFromPacket(plan.packets[2]);
    plan.commit(fb);
    assert.equal(scene.vessel.pose.position.x, fb.position.x);
    assert.ok(scene.vessel.linearVelocity);
    assert.ok(scene.vessel.angularVelocity);
  }, { position: { x: 0.2, y: 0.4, z: -0.1 } });
});

test('pose mismatch refuses teleport; dispose cancels uncommitted plan', async () => {
  await withPlanner(({ scene, vesselBody, planner, world, Jolt }) => {
    const intent = {
      active: false,
      linearVelocity: { x: 0, y: 0, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 },
    };
    scene.vessel.pose.position.y += 0.05;
    assert.throws(() => planner.prepare(intent, 1 / 120), /mismatch|teleport/);
    syncScenePoseFromBody(scene, vesselBody.getSnapshot());

    const before = bodyStateKey(vesselBody.getSnapshot());
    const plan = planner.prepare({
      active: true,
      linearVelocity: { x: 0, y: 0.05, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 },
    }, 1 / 120);
    planner.dispose();
    assert.throws(() => plan.commit(feedbackFromPacket(plan.packets[0])), /disposed|not pending/);
    assert.equal(bodyStateKey(vesselBody.getSnapshot()), before);

    // Second planner on same dedicated world after dispose.
    let stepping = false;
    const planner2 = createGlassRigidFramePlanner({
      Jolt,
      world: world.jolt,
      scene,
      vesselBody,
      bodyInterface: world.bodyInterface,
      isStepping: () => stepping,
      setStepping: (v) => { stepping = !!v; },
    });
    const plan2 = planner2.prepare(intent, 1 / 120);
    plan2.cancel();
    planner2.dispose();
    planner2.dispose();
  });
});
