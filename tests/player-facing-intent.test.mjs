import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

test('movement intent turns the player before residual velocity reverses', () => {
  const context = vm.createContext({ window: {} });
  for (const name of ['world', 'camera', 'player']) {
    vm.runInContext(readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'), context);
  }
  const math = context.window.EngineWorld;
  const up = { x: 0, y: 1, z: 0 };
  const world = { ...math, gravityBody: { flatGravity: true, g: 9.81 }, getBodyUp: () => up };
  const camera = context.window.EngineCamera.createCameraTools({ math, world });
  const body = { pos: { x: 0, y: 0.36, z: 0 }, vel: { x: 0, y: 0, z: 0 }, radius: 0.36 };
  const player = context.window.EnginePlayer.createPlayerController({
    playerIndex: 0, playerSphere: body, spheres: [body], world, math, camera,
  });
  const input = { playerUp: up, playerVel: { x: 0, y: 0, z: 4 },
    hasMoveInput: true, dirX: 0, dirY: 0, dirZ: 1, dirLen: 1,
    moveForward: { x: 0, y: 0, z: 1 } };
  assert.equal(player.updateFacing(input).z, 1);
  assert.equal(player.updateFacing({ ...input, dirZ: -1 }).z, -1);
  assert.equal(player.updateFacing({ ...input, dirX: 1, dirZ: 0 }).x, 1);
  assert.equal(player.updateFacing({ ...input, hasMoveInput: false, dirLen: 0,
    playerVel: { x: 0, y: 0, z: 0 } }).x, 1);
});
