import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const assembler = fileURLToPath(new URL('../native/tools/assemble-shaders.mjs', import.meta.url));

function readRust(rel) {
  return readFileSync(fileURLToPath(new URL(`../native/src/gfx/${rel}`, import.meta.url)), 'utf8');
}

function fnBody(src, name) {
  const start = src.indexOf(`fn ${name}`);
  assert.ok(start >= 0, `missing fn ${name}`);
  const brace = src.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(brace, i + 1);
    }
  }
  throw new Error(`unclosed fn ${name}`);
}

test('assembler exports isolated progressive cloud boot clear-cloud pair for WorldDryRelief', { timeout: 180000 }, () => {
  const result = spawnSync(process.execPath, [assembler], {
    encoding: 'utf8',
    cwd: repoRoot,
    timeout: 120000,
    windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const bootDirect = fileURLToPath(new URL('../native/shaders/generated/qa/progressive-cloud-boot-direct-prepare.wgsl', import.meta.url));
  const bootAtmos = fileURLToPath(new URL('../native/shaders/generated/qa/progressive-cloud-boot-atmosphere.wgsl', import.meta.url));
  assert.ok(existsSync(bootDirect));
  assert.ok(existsSync(bootAtmos));
  const direct = readFileSync(bootDirect, 'utf8');
  const atmosphere = readFileSync(bootAtmos, 'utf8');
  const canonicalDirect = readFileSync(
    fileURLToPath(new URL('../native/shaders/generated/ray-profiles/world-dry-relief/direct-prepare.wgsl', import.meta.url)),
    'utf8',
  );
  const canonicalAtmos = readFileSync(
    fileURLToPath(new URL('../native/shaders/generated/ray-profiles/world-dry-relief/ray-atmosphere.wgsl', import.meta.url)),
    'utf8',
  );
  assert.notEqual(direct, canonicalDirect);
  assert.notEqual(atmosphere, canonicalAtmos);
  assert.match(direct, /vec3f\(0\.0\)/);
  assert.doesNotMatch(direct, /getPrimarySkyColorFromProMiss/);
  assert.doesNotMatch(direct, /cloudPrimaryRadialPixelCoverage|fn cloudFbm/);
  assert.match(canonicalDirect, /getPrimarySkyColorFromProMiss/);
  assert.match(atmosphere, /quantizeToF16\(getPrimarySkyColor\(rd\)\)/);
});

test('native renderer schedules progressive canonical on optional worker after present only', () => {
  const renderer = readRust('renderer.rs');
  assert.match(renderer, /progressive_cloud_session/);
  assert.match(renderer, /progressive_cloud_first_presented/);
  assert.match(renderer, /fn schedule_progressive_cloud_canonical/);
  assert.match(renderer, /OptionalKind::ProgressiveCloudCanonical/);
  assert.match(renderer, /output\.present\(\)[\s\S]*schedule_progressive_cloud_canonical/);
  assert.match(renderer, /pro-optional-warmup/);
  assert.doesNotMatch(renderer, /pro-progressive-cloud/);
  assert.match(renderer, /has_window_surface\(\)/);
  assert.match(renderer, /native_progressive_cloud_first_present_for_window_presentation/);
});

test('window admission threads progressive_cloud_boot through warmup spawn (not env in graph ctor)', () => {
  const renderer = readRust('renderer.rs');
  const rayInit = readRust('ray_init.rs');
  const frame = readRust('pro_frame.rs');
  assert.match(renderer, /progressive_cloud_boot:\s*progressive_cloud_session/);
  assert.match(renderer, /spawn_ray_warmup\([\s\S]*graph_session/);
  assert.match(rayInit, /request\.progressive_cloud_boot/);
  const ctor = fnBody(frame, 'new_with_overview_cell');
  assert.match(frame, /fn new_with_overview_cell\([^)]*progressive_cloud_boot:\s*bool/);
  assert.match(ctor, /if progressive_cloud_boot && profile == ShaderProfile::WorldDryRelief/);
  assert.doesNotMatch(ctor, /native_progressive_cloud_first_present_for_window_presentation/);
});

test('shader profile and frame graph gate opt-in and frame-boundary publication', () => {
  const profile = readRust('shader_profile.rs');
  const frame = readRust('pro_frame.rs');
  const renderer = readRust('renderer.rs');
  assert.match(profile, /AIR_NATIVE_PROGRESSIVE_CLOUD_FIRST_PRESENT/);
  assert.match(profile, /native_progressive_cloud_first_present_for_window_presentation/);
  assert.match(profile, /progressive_cloud_boot_direct_prepare_source/);
  assert.match(frame, /new_with_progressive_cloud_boot/);
  assert.match(frame, /needs_progressive_cloud_canonical/);
  assert.match(frame, /ProgressiveCloudCanonical/);
  assert.match(frame, /Ignored stale progressive cloud canonical publication/);
  assert.match(frame, /queue_progressive_cloud_canonical/);
  assert.match(frame, /graph_session_matches/);
  assert.match(renderer, /Ignored stale optional completion/);
  assert.match(renderer, /Ignored stale ray warmup completion/);
  assert.match(renderer, /record_progressive_cloud_failure_once/);
  assert.match(renderer, /optional_failures[\s\S]*OptionalKind::ProgressiveCloudCanonical/);
});

test('relief cache reset retains progressive boot promotion across scene leave', () => {
  const frame = readRust('pro_frame.rs');
  const reset = fnBody(frame, 'reset_to_base');
  assert.doesNotMatch(reset, /progressive_cloud_boot\s*=\s*false/);
  assert.doesNotMatch(reset, /progressive_cloud_canonical\s*=\s*false/);
});

test('optional scheduler does not starve on pending progressive canonical', () => {
  const renderer = readRust('renderer.rs');
  const schedule = fnBody(renderer, 'schedule_optional');
  assert.doesNotMatch(schedule, /progressive_pending/);
  assert.doesNotMatch(schedule, /needs_progressive_cloud_canonical/);
});

test('stale optional completion is rejected by graph session even under same warmup profile', () => {
  const renderer = readRust('renderer.rs');
  const poll = fnBody(renderer, 'poll_ray_warmup');
  assert.match(renderer, /graph_session_matches\(&session\)/);
  assert.match(renderer, /Arc::ptr_eq\(&job_session, &session\)/);
  assert.match(poll, /Ignored stale ray warmup completion/);
  assert.match(poll, /Arc::ptr_eq\(&job\.session, &session\)/);
});

test('rejected progressive canonical publish records failure once without target invalidation', () => {
  const renderer = readRust('renderer.rs');
  const poll = fnBody(renderer, 'poll_ray_warmup');
  assert.match(poll, /Progressive cloud canonical attach rejected/);
  assert.match(poll, /record_progressive_cloud_failure_once/);
  assert.match(poll, /graph\.revision\(\) > revision_before/);
});

test('orbit reentry wait cloud QA requires second guard and preserves default 360-frame quit', () => {
  const lib = readFileSync(fileURLToPath(new URL('../native/src/lib.rs', import.meta.url)), 'utf8');
  assert.match(lib, /AIR_NATIVE_ORBIT_REENTRY_WAIT_CLOUD_QA/);
  assert.match(lib, /orbit_reentry_wait_cloud_qa_requested/);
  assert.match(lib, /orbit_reentry_qa_requested/);
  assert.match(lib, /360 if !self\.orbit_reentry_wait_cloud_qa => actions\.quit = true/);
  assert.match(lib, /ORBIT_REENTRY_WAIT_CLOUD_QA_TIMEOUT_SECS/);
});

test('canonical cloud present witness requires live graph owner not pending optional job', () => {
  const renderer = readRust('renderer.rs');
  const frame = readRust('pro_frame.rs');
  assert.match(renderer, /fn witness_orbit_reentry_canonical_cloud_present/);
  assert.match(renderer, /graph_session_matches\(&self\.graph_session\)/);
  assert.match(renderer, /OptionalKind::ProgressiveCloudCanonical/);
  assert.match(renderer, /active_owner_matches_targets/);
  assert.match(frame, /fn active_owner_matches_targets/);
  assert.match(frame, /Arc::ptr_eq\(&self\.owner, &targets\.owner\)/);
});
