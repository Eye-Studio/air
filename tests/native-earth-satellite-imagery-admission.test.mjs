import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);

test('native Earth spawn satellite imagery is Planet-only env opt-in with manifest contract', () => {
  const profile = readFileSync(new URL('native/src/gfx/shader_profile.rs', root), 'utf8');
  const rayInit = readFileSync(new URL('native/src/gfx/ray_init.rs', root), 'utf8');
  const renderer = readFileSync(new URL('native/src/gfx/renderer.rs', root), 'utf8');
  const spawn = readFileSync(new URL('native/src/world/earth_spawn_imagery.rs', root), 'utf8');
  const rayScene = readFileSync(new URL('shaders/webgpu/ray-scene.js', root), 'utf8');

  assert.match(profile, /fn native_earth_satellite_imagery_enabled/);
  assert.match(profile, /AIR_NATIVE_EARTH_SATELLITE_IMAGERY/);
  assert.match(rayInit, /reserve_spawn_terrain/);
  assert.doesNotMatch(rayInit, /try_load\(&root\)/);
  assert.match(renderer, /spawn_imagery_residency/);
  assert.match(renderer, /NativeEarthSpawnImageryResidencyHost/);
  assert.match(renderer, /native_earth_satellite_imagery_enabled/);
  assert.match(renderer, /GameSceneKind::Planet/);
  assert.match(renderer, /earth_spawn_terrain_tile/);
  assert.doesNotMatch(spawn, /gfx::textures/);
  assert.match(spawn, /CpuRgbaAtlas/);
  assert.match(spawn, /nasa-blue-marble/);
  assert.match(spawn, /imagery\/7\/127\/47/);
  assert.match(spawn, /rejects derived tile/);
  const pkg = readFileSync(new URL('tools/helpers/earth-spawn-imagery-package.mjs', root), 'utf8');
  const demo = readFileSync(new URL('tools/native-demo-package.mjs', root), 'utf8');
  assert.match(pkg, /verifyEarthSpawnImageryForPackage/);
  assert.match(pkg, /assertAdmittedEarthSpawnImagerySnapshot/);
  assert.doesNotMatch(pkg, /readdir|walk|glob/);
  assert.match(demo, /verifyEarthSpawnImageryForPackage\(sourceRoot\)/);
  assert.match(demo, /admitted:\s*earthSpawnImageryAdmitted/);
  assert.match(rayScene, /u\.terrainTile\.x > u\.terrainTile\.w/);
  const gpu = readFileSync(new URL('native/src/gfx/earth_spawn_imagery_gpu_tests.rs', root), 'utf8');
  assert.match(gpu, /native_earth_spawn_imagery_readback_gpu/);
  assert.match(gpu, /AIR_NATIVE_EARTH_SPAWN_IMAGERY_GPU/);
  assert.match(gpu, /SPAWN_TERRAIN_TILE/);
  assert.match(gpu, /earth_spawn_imagery::try_load/);
});