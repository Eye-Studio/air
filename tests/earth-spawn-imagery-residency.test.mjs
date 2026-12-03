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

  assert.match(residency, /update_camera_demand/);
  assert.match(residency, /try_begin_admission/);
  assert.match(residency, /preserve_inflight/);

  assert.match(host, /earth-spawn-imagery-admit/);
  assert.match(host, /publish_spawn_imagery_atlas/);
  assert.match(host, /try_load/);
  assert.match(host, /update_camera_demand/);
  assert.match(host, /try_begin_admission/);
  assert.match(host, /admission_transport/);
  const bindPlanetScene = host.match(
    /pub fn bind_planet_scene[\s\S]*?^    \}/m,
  )?.[0];
  assert.ok(bindPlanetScene, 'bind_planet_scene must exist');
  assert.doesNotMatch(bindPlanetScene, /drop_admission_transport/);
  assert.match(host, /TryRecvError::Empty/);
  assert.match(host, /TryRecvError::Disconnected/);
  assert.doesNotMatch(host, /\.expect\("earth-spawn-imagery admission thread"\)/);
  assert.match(host, /adopt_warmup_terrain_mips/);
  assert.match(host, /block_warmup_terrain_mips_unavailable/);
  assert.match(host, /clear_satellite_gpu_publish_block/);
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
  assert.match(renderer, /spawn_imagery_residency\.env_session_active\(\)/);
  assert.match(renderer, /set_planet_demand_enabled/);
  assert.match(renderer, /begin_env_session/);
  assert.doesNotMatch(
    renderer,
    /spawn_imagery_residency\s*=\s*NativeEarthSpawnImageryResidencyHost::new\(false\)/,
  );
  assert.match(host, /env_session/);
  assert.match(host, /set_planet_demand_enabled/);
  assert.match(host, /has_admission_transport/);
  assert.match(residency, /set_planet_demand_enabled/);
  assert.match(residency, /planet_demand_disabled_preserves_inflight/);
  assert.match(residency, /planet_demand_disabled_discards_completed_admission/);
  assert.match(residency, /admission scene activation is stale/);
  assert.match(residency, /bind_scene_keeps_inflight_until_stale_admission_discard/);
  assert.match(renderer, /adopt_warmup_terrain_mips/);
  assert.match(renderer, /spawn_terrain_mipmap_pass/);
  assert.match(renderer, /publish_frame_boundary/);
  assert.match(renderer, /observe_camera/);
});