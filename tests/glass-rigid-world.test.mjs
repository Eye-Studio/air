import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createGlassRigidWorld } from '../engine/game/glass-rigid-world.mjs';
import { createGlassRigidFramePlanner } from '../engine/game/glass-rigid-frame.mjs';

const feedback = p => ({ position: { x: p[20], y: p[21], z: p[22] },
  orientation: { x: p[24], y: p[25], z: p[26], w: p[27] } });

test('dedicated glass world keeps millimeter floor contacts and authenticates private plans', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  const scene = createGlassLiquidScene();
  let context;
  const rigid = createGlassRigidWorld({ Jolt, scene, createPlanner: options => {
    context = options; return createGlassRigidFramePlanner(options);
  } });
  try {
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
