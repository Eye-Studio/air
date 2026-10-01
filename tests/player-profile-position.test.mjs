import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function setup(flatGravity, height) {
  const context = vm.createContext({ window: {}, console });
  for (const name of ['world', 'player']) {
    vm.runInContext(readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'), context);
  }
  const math = context.window.EngineWorld;
  const center = { x: 1000000, y: -6371000, z: 2000000 };
  const radius = 6371000;
  const body = { pos: flatGravity ? { x: 2, y: height, z: 3 }
    : { x: center.x, y: center.y + radius + height, z: center.z },
  vel: { x: 3, y: 2, z: -4 }, radius: 0.36 };
  const world = { ...math, gravityBody: { flatGravity, center, radius },
    getBodyUp: p => math.getUpAt(p, center) };
  const ctrl = context.window.EnginePlayer.createPlayerController({
    playerIndex: 0, playerSphere: body, spheres: [body], world, math,
    camera: { getBallCameraBasis() {} },
  });
  return { ctrl, body, world };
}

test('asset profile preserves orbital and airborne positions and velocities', () => {
  for (const [flat, height] of [[false, 199875.36], [false, 12], [true, 5]]) {
    const { ctrl, body } = setup(flat, height);
    const pos = { ...body.pos };
    const vel = { ...body.vel };
    ctrl.applyPhysicsProfile();
    assert.deepEqual(body.pos, pos);
    assert.deepEqual(body.vel, vel);
  }
});

test('asset profile still repairs actual surface penetration after radius update', () => {
  for (const flat of [false, true]) {
    const { ctrl, body, world } = setup(flat, 0.1);
    ctrl.applyPhysicsProfile();
    const gap = flat ? body.pos.y - body.radius
      : world.surfaceContactGap(body.pos, body.radius,
        world.gravityBody.center, world.gravityBody.radius);
    assert.ok(Math.abs(gap) < 1e-8, `gap=${gap}`);
  }
});
