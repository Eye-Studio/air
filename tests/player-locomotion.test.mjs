import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function setup(backend) {
  const context = vm.createContext({ window: {} });
  for (const name of ['world', 'camera', 'player']) {
    vm.runInContext(readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'), context);
  }
  // This checks intent delivery, not solver equivalence: stop at the solver
  // boundary and observe the velocity passed by the production facade.
  const applyDelta = ({ player, locoDelta }) => {
    player.vel.x += locoDelta.deltaVx;
    player.vel.y += locoDelta.deltaVy;
    player.vel.z += locoDelta.deltaVz;
    return { playerHit: 0, impact: 0, contacts: [] };
  };
  context.window.EngineBodyPhysics = {
    runWasmBodyStep: applyDelta,
    runJsBodyStep: () => ({ isGrounded: true }),
  };
  vm.runInContext(readFileSync(new URL('../engine/physics/engine.js', import.meta.url), 'utf8'), context);
  const math = context.window.EngineWorld;
  const up = { x: 0, y: 1, z: 0 };
  const world = { ...math, gravityBody: { flatGravity: true, g: 9.81 }, getBodyUp: () => up };
  const camera = context.window.EngineCamera.createCameraTools({ math, world });
  const body = { pos: { x: 0, y: 0.36, z: 0 }, vel: { x: 0, y: 0, z: 0 }, radius: 0.36 };
  const controller = context.window.EnginePlayer.createPlayerController({
    playerIndex: 0, playerSphere: body, spheres: [body], world, math, camera,
  });
  const engine = context.window.EnginePhysics.createPhysicsEngine({
    maxSpheres: 32, floatsPerSphere: 10, useWasmBodyPhysics: true,
  });
  engine.setBackendMode(backend);
  if (backend === 'wasm') Object.assign(engine.wasm, { loaded: true, bufferView: [], stepBodyLocal: () => {} });
  if (backend === 'jolt') engine.jolt.body = { ready: true, stepBody: applyDelta };
  return { engine, controller, body, math, up };
}

test('player speed ramp advances once per frame for JS, WASM and Jolt intent delivery', () => {
  const worlds = ['js', 'wasm', 'jolt'].map(setup);
  for (let i = 0; i < 120; i++) {
    const moving = i < 80;
    const sprint = i >= 30 && i < 60;
    for (const w of worlds) {
      const result = w.engine.stepPlayer({
        player: w.body, playerUp: w.up, playerCtrl: w.controller,
        dirX: moving ? 1 : 0, dirY: 0, dirZ: 0, dirLen: moving ? 1 : 0,
        playerHasMoveInput: moving, playerIsSprinting: sprint,
        bodyCenter: { x: 0, y: -6371000, z: 0 }, bodyRadius: 6371000,
        floorBounceGlobal: 0, objBounceGlobal: 0, damping: 0,
        getBodyUp: () => w.up, dot3: w.math.dot3,
        resolveSphereBoxCollisions: () => false, sceneObjects: [],
        playerIndex: 0, spheres: [w.body], queueCollisionAudio: () => {},
        dt: 1/60, g: 0, flatGravity: true, gravityScale: 1,
      });
      assert.ok(['js', 'wasm', 'jolt'].includes(result.backendUsed));
    }
    if (i === 0) assert.ok(Math.abs(worlds[0].controller.moveSpeed - (10/3.6)/0.4/60) < 1e-12);
    for (const w of worlds.slice(1)) {
      assert.ok(Math.abs(w.controller.moveSpeed - worlds[0].controller.moveSpeed) < 1e-12, `frame ${i}: ramp`);
      for (const axis of ['x', 'y', 'z']) {
        assert.ok(Math.abs(w.body.vel[axis] - worlds[0].body.vel[axis]) < 1e-12, `frame ${i}: ${axis}`);
      }
    }
  }
  assert.equal(worlds[0].controller.moveSpeed, 0);
});

test('facade honors selected jolt backend (lab-equivalent flat scene) without forcing js', () => {
  const w = setup('jolt');
  assert.equal(w.engine.getBackendMode(), 'jolt');
  const result = w.engine.stepPlayer({
    player: w.body, playerUp: w.up, playerCtrl: w.controller,
    dirX: 0, dirY: 0, dirZ: 0, dirLen: 0,
    playerHasMoveInput: false, playerIsSprinting: false,
    bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 0,
    floorBounceGlobal: 0, objBounceGlobal: 0, damping: 0,
    getBodyUp: () => w.up, dot3: w.math.dot3,
    resolveSphereBoxCollisions: () => false, sceneObjects: [],
    playerIndex: 0, spheres: [w.body], queueCollisionAudio: () => {},
    dt: 1/60, g: 9.81, flatGravity: true,
  });
  assert.equal(result.backendUsed, 'jolt');
});
