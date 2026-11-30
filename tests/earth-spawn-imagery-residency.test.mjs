import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { earthSpawnImageryTerrainTile } from '../tools/helpers/earth-spawn-imagery-contract.mjs';

const root = new URL('../', import.meta.url);

test('native Earth spawn imagery residency keeps camera demand and frame-boundary publish', () => {
  const residency = readFileSync(
    new URL('native/src/world/earth_spawn_imagery_residency.rs', root),
    'utf8',
  );
  const host = readFileSync(
    new URL('native/src/gfx/earth_spawn_imagery_residency_host.rs', root),
    'utf8',
  );
  const rayInit = readFileSync(new URL('native/src/gfx/ray_init.rs', root), 'utf8');
  const renderer = readFileSync(new URL('native/src/gfx/renderer.rs', root), 'utf8');

  assert.match(residency, /contains_point_in_spawn_window/);
  assert.match(residency, /EarthSpawnImageryResidencyOwner/);
  assert.match(residency, /admission generation is stale/);
  assert.match(residency, /inflight_generation/);
  assert.match(residency, /publish_frame_boundary/);

  const tile = earthSpawnImageryTerrainTile();
  assert.equal(tile.length, 4);

  assert.match(host, /earth-spawn-imagery-admit/);
  assert.match(host, /publish_spawn_imagery_atlas/);
  assert.match(host, /try_load/);
  assert.match(host, /adopt_warmup_terrain_mips/);
  assert.doesNotMatch(host, /pollster::block_on/);
  assert.match(host, /rollback_satellite_gpu_publish/);
  assert.match(residency, /rollback_satellite_gpu_publish/);
  assert.match(host, /block_satellite_gpu_publish/);
  assert.match(residency, /satellite_gpu_blocked/);

  assert.doesNotMatch(rayInit, /try_load\(&root\)/);
  assert.doesNotMatch(rayInit, /spawn imagery warmup requires terrain mipmap pass/);
  assert.match(rayInit, /Spawn imagery optional terrain mipmap pass unavailable/);
  assert.match(rayInit, /reserve_spawn_terrain/);
  assert.match(rayInit, /spawn_terrain_mipmap_pass/);

  assert.match(renderer, /spawn_imagery_residency/);
  assert.match(renderer, /adopt_warmup_terrain_mips/);
  assert.match(renderer, /spawn_terrain_mipmap_pass/);
  assert.match(renderer, /publish_frame_boundary/);
  assert.match(renderer, /observe_camera/);
});