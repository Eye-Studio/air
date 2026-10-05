import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createGlassRigidWorld } from '../engine/game/glass-rigid-world.mjs';
import { createGlassRigidFramePlanner } from '../engine/game/glass-rigid-frame.mjs';
import { LiquidRigidFeedbackConsumerAbi } from '../engine/physics/liquid-rigid-feedback.mjs';

const feedback = p => ({ position: { x: p[20], y: p[21], z: p[22] },
  orientation: { x: p[24], y: p[25], z: p[26], w: p[27] } });

function reactionSnap(extra = {}) {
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

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function f32v(x, y, z) {
  return [Math.fround(x), Math.fround(y), Math.fround(z)];
}

async function openReactionWindow(rigid, scene, intent = { active: false }) {
  const plan = rigid.prepare(intent, scene.fixedStep);
  const result = plan.commit(feedback(plan.packets.at(-1)));
  return { plan, result };
}

for (const method of ['RemoveBody', 'DestroyBody']) {
  test(`world cleanup retries ${method} failure without destroying live dependencies`, async () => {
    const Jolt = await (await import('jolt-physics')).default();
    let context, worldDestroyed = 0, calls = 0;
    const tracked = { ...Jolt, destroy(value) {
      if (value === context?.world) worldDestroyed++;
      Jolt.destroy(value);
    } };
    const rigid = createGlassRigidWorld({ Jolt: tracked, scene: createGlassLiquidScene(),
      createPlanner(options) { context = options; return createGlassRigidFramePlanner(options); } });
    const bi = context.bodyInterface;
    const original = bi[method].bind(bi);
    bi[method] = id => {
      calls++;
      if (calls === 1) throw Error(`injected ${method}`);
      return original(id);
    };
    try {
      assert.throws(() => rigid.dispose(), new RegExp(`injected ${method}`));
      assert.equal(worldDestroyed, 0);
      assert.throws(() => rigid.getSnapshot(), /disposed/);
      rigid.dispose();
      assert.equal(worldDestroyed, 1);
      assert.equal(calls, 3, 'failed vessel call, retried vessel call, floor call');
      rigid.dispose();
      assert.equal(worldDestroyed, 1);
      assert.equal(calls, 3);
    } finally {
      bi[method] = original;
      rigid.dispose();
    }
  });
}

test('dedicated glass world keeps millimeter floor contacts and authenticates private plans', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  const scene = createGlassLiquidScene();
  let context;
  const rigid = createGlassRigidWorld({ Jolt, scene, createPlanner: options => {
    context = options; return createGlassRigidFramePlanner(options);
  } });
  try {
    assert.equal(rigid.applyReaction, undefined);
    assert.equal(rigid.reactionCapture, undefined);
    context.setStepping(true);
    assert.throws(() => rigid.dispose(), /physics step/);
    context.setStepping(false);
    assert.ok(rigid.getSnapshot());
    const plan = rigid.prepare({ active: false }, scene.fixedStep);
    const original = feedback(plan.packets.at(-1));
    plan.packets.at(-1)[20] = 10;
    assert.throws(() => plan.commit(feedback(plan.packets.at(-1))), /packet mutated/);
    plan.cancel();
    const clean = rigid.prepare({ active: false }, scene.fixedStep);
    const valid = feedback(clean.packets.at(-1));
    assert.throws(() => clean.commit({ ...valid, position: { ...valid.position,
      x: original.position.x + Number.EPSILON } }), /exact f32/);
    clean.commit(valid);
    for (let i = 0; i < 240; i++) {
      const step = rigid.prepare({ active: false }, scene.fixedStep);
      step.commit(feedback(step.packets.at(-1)));
    }
    const rest = rigid.getSnapshot();
    assert.ok(rest.position.y >= scene.floorY - 5e-5, `floor penetration ${scene.floorY-rest.position.y}`);
    assert.ok(rest.position.y < scene.floorY + .0001);
    const grab = rigid.prepare({ active: true, linearVelocity: { x: 0, y: .2, z: 0 },
      angularVelocity: { x: .5, y: 0, z: 0 } }, .025);
    assert.ok(grab.packets.length === 3);
    grab.commit(feedback(grab.packets.at(-1)));
    assert.ok(scene.vessel.pose.position.y > rest.position.y);
    assert.ok(Math.abs(scene.vessel.pose.orientation.x) > .001);
  } finally { context.setStepping(false); rigid.dispose(); rigid.dispose(); }
});

test('world initialization releases early settings-owned filters on a constructor fault', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  const freed = [];
  const tracked = { ...Jolt, destroy: value => { freed.push(value); Jolt.destroy(value); },
    BroadPhaseLayerInterfaceTable: class { constructor() { throw Error('injected broadphase'); } } };
  assert.throws(() => createGlassRigidWorld({ Jolt: tracked, scene: createGlassLiquidScene(),
    createPlanner: createGlassRigidFramePlanner }), /injected broadphase/);
  assert.equal(freed.filter(v => v instanceof Jolt.JoltSettings).length, 1);
});

test('reactionFeedback: WASM impulse, duplicate, prepare velocity, guards, dispose', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  const scene = createGlassLiquidScene();
  let context;
  const rigid = createGlassRigidWorld({
    Jolt, scene, reactionFeedback: true,
    createPlanner: options => {
      context = options;
      return createGlassRigidFramePlanner(options);
    },
  });
  try {
    assert.equal(typeof rigid.applyReaction, 'function');
    assert.deepEqual(rigid.reactionCapture, {
      ownerGeneration: 1,
      bodyGeneration: context.vesselBody.bodyGeneration,
      solverFrameGeneration: 1,
      momentReference: LiquidRigidFeedbackConsumerAbi.MOMENT_REFERENCE,
      origin: [0, 0, 0],
      axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    });
    assert.equal(context.vesselBody.bodyGeneration, 1);

    assert.throws(() => rigid.applyReaction(reactionSnap()), /committed plan|before next prepare/);
    assert.throws(
      () => rigid.prepare({ active: false }, scene.fixedStep * 2),
      /single substep|fixedStep/,
    );

    const pending = rigid.prepare({ active: false }, scene.fixedStep);
    assert.throws(() => rigid.applyReaction(reactionSnap()), /plan pending|trial and commit/);
    pending.cancel();
    assert.throws(() => rigid.applyReaction(reactionSnap()), /committed plan|before next prepare/);

    await openReactionWindow(rigid, scene);
    assert.throws(()=>rigid.prepare({active:false},scene.fixedStep),/previous reaction/);
    const poseBefore = {
      position: { ...scene.vessel.pose.position },
      orientation: { ...scene.vessel.pose.orientation },
    };

    assert.throws(() => rigid.applyReaction(reactionSnap({ accepted: false })), /accepted:true/);
    assert.throws(
      () => rigid.applyReaction(reactionSnap({ linear: [Number.NaN, 0, 0], angular: [0, 0, 0] })),
      /linear|finite|f32/,
    );
    assert.throws(
      () => rigid.applyReaction(reactionSnap({ bodyGeneration: 9, linear: f32v(.01, 0, 0) })),
      /generation/,
    );

    const before = rigid.getSnapshot();
    const mass = context.vesselBody.geometry.massKg;
    const invMass = 1 / mass;
    const linear = f32v(0.05, 0, 0);
    const cLocal = [before.centerOfMass.x, before.centerOfMass.y, before.centerOfMass.z];
    const angular = f32v(...cross(cLocal, linear));
    const metrics = rigid.applyReaction(reactionSnap({ linear, angular }));
    assert.equal(metrics.applied, true);
    assert.equal(metrics.frameId, 1);
    assert.deepEqual(metrics.linear, linear);
    const after = rigid.getSnapshot();
    const dvx = after.linearVelocity.x - before.linearVelocity.x;
    assert.ok(Math.abs(dvx - linear[0] * invMass) < 2e-4,
      `Δvx ${dvx} vs J/m ${linear[0] * invMass} mass=${mass}`);
    assert.ok(Math.abs(after.angularVelocity.x - before.angularVelocity.x) < 2e-4);
    assert.ok(Math.abs(after.angularVelocity.y - before.angularVelocity.y) < 2e-4);
    assert.ok(Math.abs(after.angularVelocity.z - before.angularVelocity.z) < 2e-4);
    assert.equal(scene.vessel.linearVelocity.x, after.linearVelocity.x);
    assert.equal(scene.vessel.angularVelocity.x, after.angularVelocity.x);
    assert.equal(scene.vessel.pose.position.x, poseBefore.position.x);
    assert.equal(scene.vessel.pose.position.y, poseBefore.position.y);
    assert.equal(scene.vessel.pose.position.z, poseBefore.position.z);
    assert.equal(scene.vessel.pose.orientation.w, poseBefore.orientation.w);

    const dup = rigid.applyReaction(reactionSnap({ linear, angular }));
    assert.equal(dup.applied, false);
    assert.equal(rigid.getSnapshot().linearVelocity.x, after.linearVelocity.x);

    assert.throws(
      () => rigid.applyReaction(reactionSnap({ frameId: 3, linear: f32v(0, 0.01, 0), angular: f32v(0, 0, 0) })),
      /chronology/,
    );

    const upLinear = f32v(0, 0.08, 0);
    const upAngular = f32v(...cross(cLocal, upLinear));
    assert.throws(()=>rigid.applyReaction(reactionSnap({frameId:2})),/chronology/);
    await openReactionWindow(rigid, scene);
    assert.throws(()=>rigid.applyReaction(reactionSnap({frameId:1})),/chronology/);
    const boosted = rigid.applyReaction(reactionSnap({
      frameId: 2, linear: upLinear, angular: upAngular,
    }));
    assert.equal(boosted.applied, true);
    const reactedVy = rigid.getSnapshot().linearVelocity.y;
    assert.ok(reactedVy > after.linearVelocity.y + 0.01, `reacted vy ${reactedVy}`);

    const next = rigid.prepare({ active: false }, scene.fixedStep);
    assert.ok(next.finalSnapshot.linearVelocity.y > after.linearVelocity.y,
      'next prepare must integrate from reacted velocity');
    next.commit(feedback(next.packets.at(-1)));

    context.setStepping(true);
    assert.throws(() => rigid.applyReaction(reactionSnap({ frameId: 3 })), /between-step|step/);
    context.setStepping(false);
  } finally {
    context.setStepping(false);
    rigid.dispose();
    assert.throws(() => rigid.applyReaction(reactionSnap({ frameId: 3 })), /disposed/);
    assert.throws(() => rigid.prepare({ active: false }, scene.fixedStep), /disposed/);
    rigid.dispose();
  }
});

test('reactionFeedback option rejects non-boolean', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  assert.throws(() => createGlassRigidWorld({
    Jolt, scene: createGlassLiquidScene(), createPlanner: createGlassRigidFramePlanner,
    reactionFeedback: 1,
  }), /reactionFeedback|boolean/);
});
