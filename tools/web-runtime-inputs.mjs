import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import materialTextures from '../engine/character/material-textures.json' with { type: 'json' };

const characterTextures = ['color', 'normal', 'metallic', 'roughness'].map(role => {
  const name = materialTextures[role];
  if (typeof name !== 'string' || !/^[\w .-]+$/.test(name)) {
    throw new Error(`Invalid character texture filename for ${role}`);
  }
  return `assets/character/textures/${name}`;
});

export const WEB_RUNTIME_FILES = Object.freeze([
  'index.html',
  'styles.css',
  'pkg/physics_wasm.js',
  'pkg/physics_wasm_bg.wasm',
  'node_modules/jolt-physics/dist/jolt-physics.wasm-compat.js',
  'assets/earth_bmng_august_16384.jpg',
  'assets/earth_black_marble_8192.jpg',
  'assets/lab/floor_parquet.jpg',
  'assets/lab/wall_plaster.jpg',
  'assets/character/breathing-idle-mesh.fbx',
  'assets/character/running.fbx',
  'assets/character/running-2.fbx',
  'assets/character/jumping.fbx',
  'assets/character/jump-run.fbx',
  'assets/character/falling.fbx',
  ...new Set(characterTextures),
]);

export async function assertWebRuntimeInputs(root) {
  const failures = [];
  for (const path of WEB_RUNTIME_FILES) {
    try {
      const info = await stat(join(root, path));
      if (!info.isFile() || info.size === 0) failures.push(`${path}: not a nonempty file`);
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
      failures.push(`${path}: missing`);
    }
  }
  for (const path of ['assets', 'shaders/compute']) {
    try {
      if (!(await stat(join(root, path))).isDirectory()) failures.push(`${path}: not a directory`);
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
      failures.push(`${path}: missing`);
    }
  }
  if (failures.length) {
    throw new Error(`Missing required web runtime inputs:\n${failures.join('\n')}\nBuild physics_wasm with wasm-pack and install npm dependencies before rebuilding.`);
  }
}
