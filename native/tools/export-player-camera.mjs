import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

/** Bake the native fixed-height rig from the actual shared game controller. */
export function buildPlayerCameraContract() {
  const scope = { window: {} };
  for (const file of ['world.js', 'player.js'])
    vm.runInNewContext(readFileSync(new URL('../../engine/' + file, import.meta.url), 'utf8'), scope);
  const player = scope.window.EnginePlayer;
  const radius = player.COLLISION_RADIUS, height = player.HEIGHT;
  const controller = player.createPlayerController({ playerIndex: 0,
    playerSphere: { radius }, spheres: [], world: {}, math: scope.window.EngineWorld, camera: {} });
  controller.setCharacterLayer({ ready: true, getPhysicsProfile: () => ({ height }) });
  const rig = controller.getThirdPersonRig({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
  const contract = { RADIUS: radius, HEIGHT: height, CAMERA_ANCHOR_OFFSET: rig.cameraAnchor.y,
    CAMERA_DISTANCE: rig.distBack, CAMERA_HEIGHT_OFFSET: rig.heightOffset, CAMERA_MIN_DISTANCE: rig.minCamDist };
  if (Object.values(contract).some(value => !Number.isFinite(value)) || !(radius > 0 && height > 0 && rig.distBack > 0))
    throw Error('Invalid shared player camera contract');
  return Object.freeze(contract);
}

export function playerCameraRustSource() {
  const literal = value => Number.isInteger(value) ? value.toFixed(1) : String(value);
  return '// Generated from engine/player.js; distances in metres.\n'
    + Object.entries(buildPlayerCameraContract()).map(([name, value]) => `pub const ${name}: f64 = ${literal(value)};\n`).join('');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('Expected player camera Rust output path');
  writeFileSync(process.argv[2], playerCameraRustSource());
}
