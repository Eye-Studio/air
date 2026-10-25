import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const context = vm.createContext({ window: {} });
for (const name of ['world', 'camera', 'player']) {
  vm.runInContext(readFileSync(new URL(`../../engine/${name}.js`, import.meta.url), 'utf8'), context);
}
const math = context.window.EngineWorld;
const clone = v => ({ ...v });
const results = [];
// Flat floor, equator, arbitrary latitude, translated planetary origin.
for (const [center, up] of [
  [null, { x: 0, y: 1, z: 0 }],
  [{ x: 0, y: -6371000, z: 0 }, { x: 1, y: 0, z: 0 }],
  [{ x: 0, y: -6371000, z: 0 }, { x: 0.36, y: 0.48, z: 0.8 }],
  [{ x: 1e9, y: -2e9, z: 3e9 }, { x: 0.36, y: 0.48, z: 0.8 }],
]) {
  const body = { pos: { x: 0, y: 0.36, z: 0 }, vel: { x: 0, y: 0, z: 0 }, radius: 0.36 };
  const world = {
    ...math,
    gravityBody: { flatGravity: !center, center, radius: 6371000, g: 9.81 },
    getBodyUp: p => center ? math.getUpAt(p, center) : { x: 0, y: 1, z: 0 },
  };
  const camera = context.window.EngineCamera.createCameraTools({ math, world });
  const controller = context.window.EnginePlayer.createPlayerController({
    playerIndex: 0, playerSphere: body, spheres: [body], math, world, camera,
  });
  controller.setCharacterLayer({ ready: true, getPhysicsProfile: () => ({ height: 1.76 }) });
  const frames = [];
  for (let i = 0; i < 360; i++) {
    const gap = [-0.05, 0, 0.01, 0.03, 0.3][i % 5];
    body.pos = center
      ? { x: center.x + up.x * (6371000.36 + gap), y: center.y + up.y * (6371000.36 + gap), z: center.z + up.z * (6371000.36 + gap) }
      : { x: 12, y: 0.36 + gap, z: -20 };
    const keys = i < 80 ? ['KeyW'] : i < 160 ? ['KeyW', 'KeyD', 'ShiftLeft']
      : i < 210 ? ['KeyA', 'ShiftRight'] : i < 270 ? ['KeyS'] : [];
    const yaw = (i * 1.7) % 360;
    const controlled = i % 31 !== 0;
    const dt = [1/30, 1/60, 1/120, 0][i % 4];
    const keyMap = Object.fromEntries(keys.map(k => [k, true]));
    const input = controller.collectMoveInput({ keys: keyMap, cameraMode: controlled ? 'ball' : 'free', camYaw: yaw, playerPos: body.pos });
    const radial = [-2, 0.1, 0.5, 2][i % 4];
    const r0 = math.dot3(body.vel, input.playerUp);
    body.vel = { x: body.vel.x + input.playerUp.x * (radial-r0), y: body.vel.y + input.playerUp.y * (radial-r0), z: body.vel.z + input.playerUp.z * (radial-r0) };
    const beforeVelocity = clone(body.vel);
    controller.applyLocomotion(dt, body, input.playerUp, input.dirX, input.dirY, input.dirZ,
      input.dirLen, input.hasMoveInput, input.isSprinting);
    const locomotionVelocity = clone(body.vel);
    const grounded = i % 3 !== 0;
    controller.isGrounded = grounded;
    const jump = i % 7 === 0;
    const jumpAccepted = jump && controller.tryJump(0.8);
    const afterJump = clone(body.vel);
    const facing = clone(controller.updateFacing({ ...input, playerVel: body.vel }));
    const state = controller.buildCharacterUpdateState({
      playerPos: body.pos, playerVel: body.vel, playerUp: input.playerUp,
      renderOrigin: center || { x: 0, y: 0, z: 0 }, hasMoveInput: input.hasMoveInput,
      isSprinting: input.isSprinting, gravityBody: world.gravityBody,
    });
    const rig = controller.getThirdPersonRig(body.pos, input.playerUp);
    const position = clone(body.pos);
    controller.snapToGround(body, input.playerUp);
    frames.push({ position, yaw, dt, controlled, sprint: input.isSprinting,
      forwardAxis: Number(!!keyMap.KeyW) - Number(!!keyMap.KeyS),
      rightAxis: Number(!!keyMap.KeyD) - Number(!!keyMap.KeyA),
      direction: { x: input.dirX, y: input.dirY, z: input.dirZ }, up: input.playerUp,
      beforeVelocity, locomotionVelocity, moveSpeed: controller.moveSpeed,
      grounded, jump, jumpAccepted, afterJump, justJumped: state.justJumped, facing,
      feet: state.playerPos, rig, snappedPosition: clone(body.pos), snappedVelocity: clone(body.vel) });
  }
  results.push({ center, frames });
}
console.log(JSON.stringify(results));
