import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { prepareReliefMigration } from '../engine/terrain/relief-migration.mjs';

function setup({ fail = false } = {}) {
  const adapters = [], context = vm.createContext({ window: { EngineBodyPhysics: {}, EngineJoltBody: {
    createJoltBodyAdapter() {
      const adapter = { ready: true, destroyed: 0,
        stepBody(args) { args.spheres[0].pos.x += .125; if (fail) throw Error('staging failed'); return { terrainOwned: true }; },
        destroy() { this.destroyed++; } };
      adapters.push(adapter); return adapter;
    },
  } } });
  vm.runInContext(readFileSync(new URL('../engine/physics/engine.js', import.meta.url), 'utf8'), context);
  const engine = context.window.EnginePhysics.createPhysicsEngine({ maxSpheres: 4, floatsPerSphere: 10 });
  const old = { ready: true, stepBody() {}, destroyed: 0, destroy() { this.destroyed++; } };
  Object.assign(engine.jolt, { body: old, module: {}, ready: true });
  const sphere = { pos: { x: 1e12, y: 0, z: 0 }, vel: { x: 1, y: 2, z: 3 } };
  const args = { spheres: [sphere], sceneObjects: [], playerIndex: 0, player: sphere, terrainPatch: {} };
  return { engine, old, args, adapters };
}

test('staged world is isolated; commit/rollback select one solver and free only the loser', () => {
  const w = setup(), before = structuredClone(w.args);
  const txn = w.engine.prepareWorldGeneration(w.args);
  assert.deepEqual(w.args, before); assert.equal(w.engine.jolt.body, w.old);
  assert.equal(txn.args.player.pos.x, before.player.pos.x + .125);
  assert.throws(() => w.engine.prepareWorldGeneration(w.args), /pending/);
  txn.commit(); assert.equal(w.engine.jolt.body, w.adapters[0]); assert.equal(w.old.destroyed, 0);
  txn.rollback(); assert.equal(w.engine.jolt.body, w.old);
  txn.dispose(); txn.dispose();
  assert.equal(w.adapters[0].destroyed, 1); assert.equal(w.old.destroyed, 0);
  const accepted = w.engine.prepareWorldGeneration(w.args); accepted.commit(); accepted.dispose();
  assert.equal(w.old.destroyed, 1); assert.equal(w.adapters[1].destroyed, 0);
  assert.throws(() => accepted.rollback(), /closed/);
});

test('failed staging frees candidate and leaves live solver/poses untouched', () => {
  const w = setup({ fail: true }), before = structuredClone(w.args);
  assert.throws(() => w.engine.prepareWorldGeneration(w.args), /staging failed/);
  assert.deepEqual(w.args, before); assert.equal(w.engine.jolt.body, w.old);
  assert.equal(w.old.destroyed, 0); assert.equal(w.adapters[0].destroyed, 1);
});

test('backend switch invalidates an unpublished generation instead of reviving it later', () => {
  const w = setup(), txn = w.engine.prepareWorldGeneration(w.args);
  w.engine.setBackendMode('js');
  assert.equal(w.engine.jolt.body, w.old); assert.equal(w.adapters[0].destroyed, 1);
  assert.throws(() => txn.commit(), /stale or closed/);
});

test('a rejected rollback after the new solver advances cannot rewind live host poses', () => {
  const w = setup();
  const migration = prepareReliefMigration({
    body: { radius: 6371000, center: { x: 1e12 - 6371000, y: 0, z: 0 } },
    previous: { sampleHeight: () => 0 }, next: { sampleHeight: () => 10 },
    physicsArgs: w.args, prepareWorld: next => w.engine.prepareWorldGeneration(next),
  });
  migration.commit();
  w.engine.stepPlayer({ ...w.args,
    playerCtrl: { applyLocomotion: () => ({}) }, playerUp: { x: 1, y: 0, z: 0 },
  });
  const after = structuredClone(w.args);
  assert.throws(() => migration.rollback(), /closed/);
  assert.deepEqual(w.args, after);
  assert.equal(w.engine.jolt.body, w.adapters[0]);
  assert.equal(w.old.destroyed, 1);
  migration.dispose();
});
