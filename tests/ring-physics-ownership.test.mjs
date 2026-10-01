import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function fixture() {
  let manualCalls = 0;
  let solverCalls = 0;
  let ownsShell = true;
  const collide = () => { manualCalls++; return { grounded: true }; };
  const context = vm.createContext({ window: {
    EngineBodyPhysics: {}, EngineRing: { collideSphereWithRing: collide },
  } });
  vm.runInContext(readFileSync(new URL('../engine/physics/engine.js', import.meta.url), 'utf8'), context);
  const engine = context.window.EnginePhysics.createPhysicsEngine({
    maxSpheres: 1, floatsPerSphere: 16, useWasmBodyPhysics: false,
  });
  engine.jolt.body = { ready: true, stub: false, stepBody: () => {
    solverCalls++;
    return { contacts: [], grounded: false, shellOwned: ownsShell };
  } };
  const args = {
    playerCtrl: { applyLocomotion: () => ({}), isGrounded: false },
    player: {}, playerUp: { x: 0, y: 1, z: 0 }, orbitalRing: {}, dt: 1 / 60,
  };
  return { engine, args, context, collide,
    ownership: value => { ownsShell = value; },
    counts: () => ({ manualCalls, solverCalls }),
  };
}

test('facade uses actual step ownership without monkey-patching ring collision', () => {
  const f = fixture();
  const owned = f.engine.stepPlayer(f.args);
  assert.equal(owned.ringCollisionOwner, 'jolt');
  assert.equal(owned.playerGrounded, false, 'manual support must not overwrite solver');
  assert.deepEqual(f.counts(), { manualCalls: 0, solverCalls: 1 });
  assert.equal(f.context.window.EngineRing.collideSphereWithRing, f.collide);
  assert.deepEqual(f.args.orbitalRing, {}, 'no persistent scene ownership flag');
  f.ownership(false);
  const manual = f.engine.stepPlayer(f.args);
  assert.equal(manual.ringCollisionOwner, 'manual');
  assert.equal(manual.playerGrounded, true);
  assert.deepEqual(f.counts(), { manualCalls: 1, solverCalls: 2 });
  f.ownership(true);
  assert.equal(f.engine.stepPlayer(f.args).ringCollisionOwner, 'jolt');
  assert.deepEqual(f.counts(), { manualCalls: 1, solverCalls: 3 });
});

test('failed Jolt step cannot masquerade as a successful manual correction', () => {
  const f = fixture();
  f.engine.jolt.body.stepBody = () => { throw new Error('shell failed'); };
  assert.throws(() => f.engine.stepPlayer(f.args), /shell failed/);
  assert.equal(f.counts().manualCalls, 0);
});
