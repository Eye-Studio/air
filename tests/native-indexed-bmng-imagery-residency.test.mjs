import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import { INDEXED_BMNG_PACK_ROOT_REL } from '../tools/helpers/indexed-bmng-imagery-contract.mjs';

const root = new URL('../', import.meta.url);

test('native indexed BMNG camera residency mirrors bounded spawn host contracts', () => {
  const residency = readFileSync(
    new URL('native/src/world/indexed_bmng_imagery_residency.rs', root),
    'utf8',
  );
  const host = readFileSync(
    new URL('native/src/gfx/indexed_bmng_imagery_residency_host.rs', root),
    'utf8',
  );
  const indexed = readFileSync(new URL('native/src/world/indexed_bmng_imagery.rs', root), 'utf8');
  const renderer = readFileSync(new URL('native/src/gfx/renderer.rs', root), 'utf8');
  const profile = readFileSync(new URL('native/src/gfx/shader_profile.rs', root), 'utf8');
  const build = readFileSync(new URL('native/build.rs', root), 'utf8');
  const exporter = readFileSync(new URL('native/tools/export-indexed-bmng-contract.mjs', root), 'utf8');

  assert.match(residency, /indexed_bmng_window_at/);
  assert.match(residency, /IndexedBmngImageryResidencyOwner/);
  assert.match(residency, /hysteresis_retains_published_window_until_leave/);
  assert.match(residency, /window_x0/);
  assert.match(residency, /failed_windows/);
  assert.match(residency, /publish_frame_boundary/);

  assert.match(indexed, /pub fn imagery_window_at_z7/);
  assert.match(indexed, /contains_point_in_z7_window/);

  assert.match(host, /indexed-bmng-imagery-admit/);
  assert.match(host, /admit_indexed_bmng_window_atlas\(\s*&job\.project_root,\s*&job\.pack_rel,\s*job\.zoom,/);
  assert.match(host, /publish_spawn_imagery_atlas/);
  assert.match(host, /TryRecvError::Empty/);
  assert.match(host, /fail_satellite_gpu_publish/);
  assert.match(host, /Indexed BMNG atlas GPU upload failed/);
  assert.match(host, /fn reset_frame_state_bmng_coarse_parent/);
  assert.doesNotMatch(
    host,
    /publish_spawn_imagery_atlas[\s\S]*?\.map_err\(\|error\|/,
  );
  assert.match(residency, /fail_satellite_gpu_publish/);
  assert.match(host, /rollback_satellite_gpu_publish/);
  assert.doesNotMatch(host, /pollster::block_on/);

  assert.match(profile, /AIR_NATIVE_INDEXED_BMNG_IMAGERY/);

  assert.match(renderer, /indexed_bmng_imagery_residency/);
  assert.match(renderer, /let spawn_imagery_opt_in = spawn_imagery_env && on_planet && !indexed_imagery_env;/);
  assert.match(renderer, /IndexedBmngImageryLiveContext/);
  assert.match(renderer, /adopt_warmup_terrain_mips\(None\)/);
  assert.match(renderer, /ready_warmup == Some\(self\.requested_warmup\)/);
  assert.match(renderer, /block_warmup_terrain_mips_unavailable/);
  assert.match(renderer,
    /if self\.indexed_bmng_imagery_residency\.env_session_active\(\) \{\s*self\.indexed_bmng_imagery_residency\.poll_admission\(\);\s*if self\.indexed_bmng_imagery_residency\.owner\(\)\.enabled\(\) \{/,
    'drain an active transport before checking the publication gate');
  assert.match(host, /block_warmup_terrain_mips_unavailable/);
  assert.match(host, /clear_satellite_gpu_publish_block/);
  assert.doesNotMatch(host, /else if self\.owner\.enabled\(\)/);
  assert.match(residency, /clear_satellite_gpu_publish_block/);
  assert.match(residency, /planet_demand_disabled_discards_completed_admission_without_pending/);

  const window = imageryWindowAt(23, 0, 7);
  assert.equal(window.key, 'imagery-window/7/127/47');

  assert.match(host, /indexed_bmng_pack_root_rel/);
  assert.match(host, /let pack_rel = indexed_bmng_pack_root_rel\(\)\.to_string\(\)/);
  assert.match(host, /&job\.pack_rel/);

  assert.match(indexed, /include!\(concat!\(env!\("OUT_DIR"\), "\/indexed-bmng-contract\.rs"\)\)/);
  assert.match(indexed, /pub fn indexed_bmng_pack_root_rel\(\) -> &'static str \{[\s\S]*?PACK_ROOT_REL/s);

  assert.match(build, /export-indexed-bmng-contract\.mjs/);
  assert.match(exporter, /INDEXED_BMNG_PACK_ROOT_REL/);
  assert.match(exporter, /pub const PACK_ROOT_REL: &str = \$\{JSON\.stringify\(INDEXED_BMNG_PACK_ROOT_REL\)\}/);
  assert.equal(INDEXED_BMNG_PACK_ROOT_REL, 'assets/world/imagery/nasa-bmng-august/tiles-lod');
});

test('active BMNG GPU coarse fallback clears stale satellite terrain ABI same frame', () => {
  const host = readFileSync(
    new URL('native/src/gfx/indexed_bmng_imagery_residency_host.rs', root),
    'utf8',
  );
  const applyFallback = 'apply_satellite_gpu_coarse_fallback(';
  const uploadFailLog = 'Indexed BMNG atlas GPU upload failed';
  const mipsBlockLog =
    'Indexed BMNG atlas decoded but terrain mipmap pass is unavailable; coarse parent retained';
  const inactiveFailLog = 'Indexed BMNG inactive-layer GPU upload failed';
  const successPublishAnchor = 'frame_state.terrain_tile = publication.terrain_tile';

  assert.match(host, /fn apply_satellite_gpu_coarse_fallback/);
  assert.match(host, /TerrainMipsUnavailable/);
  assert.match(host, /ActiveLayerUploadFailed/);
  assert.match(host, /fn satellite_coarse_fallback_after_unavailable_mips_blocks_and_clears_abi/);
  assert.match(host, /fn satellite_coarse_fallback_after_upload_fail_retains_retry_and_clears_abi/);

  const uploadFailIdx = host.indexOf(uploadFailLog);
  assert.ok(uploadFailIdx >= 0, uploadFailLog);
  const uploadFailEnd = host.indexOf(successPublishAnchor, uploadFailIdx);
  assert.ok(uploadFailEnd > uploadFailIdx);
  const uploadFailBody = host.slice(uploadFailIdx, uploadFailEnd);
  assert.match(uploadFailBody, /apply_satellite_gpu_coarse_fallback/);
  assert.match(uploadFailBody, /ActiveLayerUploadFailed/);

  const mipsBlockIdx = host.indexOf(mipsBlockLog);
  assert.ok(mipsBlockIdx >= 0, mipsBlockLog);
  const mipsBlockEnd = host.indexOf('let spawn = SpawnImageryAtlas', mipsBlockIdx);
  assert.ok(mipsBlockEnd > mipsBlockIdx);
  const mipsBlockBody = host.slice(mipsBlockIdx, mipsBlockEnd);
  assert.match(mipsBlockBody, /apply_satellite_gpu_coarse_fallback/);
  assert.match(mipsBlockBody, /TerrainMipsUnavailable/);
  assert.doesNotMatch(mipsBlockBody, /fail_satellite_gpu_publish/);

  const inactiveFailIdx = host.indexOf(inactiveFailLog);
  assert.ok(inactiveFailIdx >= 0, inactiveFailLog);
  const inactiveFailBody = host.slice(inactiveFailIdx, inactiveFailIdx + 400);
  assert.doesNotMatch(inactiveFailBody, /apply_satellite_gpu_coarse_fallback/);
  assert.doesNotMatch(inactiveFailBody, /reset_frame_state_bmng_coarse_parent/);
});
