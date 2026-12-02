import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const profileRs = readFileSync(new URL('../native/src/gfx/shader_profile.rs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const rendererRs = readFileSync(new URL('../native/src/gfx/renderer.rs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const sceneBuffersRs = readFileSync(new URL('../native/src/gfx/scene_buffers.rs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

function fnBody(source, name) {
  const start = source.indexOf(`fn ${name}`);
  assert.ok(start >= 0, `missing ${name}`);
  const next = source.indexOf('\nfn ', start + 1);
  const end = next >= 0 ? next : source.length;
  return source.slice(start, end);
}

test('ordinary Planet stays world-dry unless AIR_PLANET_GLOBAL_RELIEF=1', () => {
  assert.match(profileRs, /AIR_PLANET_GLOBAL_RELIEF/);
  assert.match(profileRs, /fn planet_global_relief_qa_enabled\(\)/);
  assert.match(profileRs, /for_scene_with_planet_relief_qa/);
  assert.match(profileRs, /GameSceneKind::Planet[\s\S]*planet_relief_qa[\s\S]*WorldDryRelief/);
  assert.match(profileRs, /\(GameSceneKind::Planet, ShaderProfile::WorldDry\)/);
});

test('opt-in Earth overview primary depth readback is gated and primary-only', () => {
  const fixed = readFileSync(new URL('../native/src/gfx/orbit_fixed_frame_gpu_tests.rs', import.meta.url), 'utf8');
  assert.match(fixed, /fn native_earth_overview_relief_readback_gpu/);
  assert.match(fixed, /AIR_NATIVE_EARTH_OVERVIEW_RELIEF_GPU/);
  assert.match(fixed, /publish_frame_boundary/);
  assert.match(fixed, /ProTracePass::new_for_profile/);
  assert.doesNotMatch(
    fnBody(fixed, 'native_earth_overview_relief_readback_gpu'),
    /OptionalKind::Reflections/,
  );
});

test('opt-in Earth overview primary GPU bench is gated, timestamped, and not 1x1', () => {
  const fixed = readFileSync(new URL('../native/src/gfx/orbit_fixed_frame_gpu_tests.rs', import.meta.url), 'utf8');
  assert.match(fixed, /fn native_earth_overview_relief_bench_gpu/);
  assert.match(fixed, /AIR_NATIVE_EARTH_OVERVIEW_RELIEF_BENCH/);
  assert.match(fixed, /TIMESTAMP_QUERY_INSIDE_ENCODERS/);
  assert.match(fixed, /overview_primary_timed_cohort/);
  assert.match(fixed, /overview_median_p95/);
  const bench = fnBody(fixed, 'native_earth_overview_relief_bench_gpu');
  assert.match(bench, /create_targets\(&device, WIDTH, HEIGHT\)/);
  assert.doesNotMatch(bench, /create_targets\(&device, 1, 1\)/);
  assert.doesNotMatch(bench, /OptionalKind::Reflections/);
});

test('opt-in full-scene Earth overview A/B reuses fixed fixture, transaction, and FrameProfile stages', () => {
  const fixed = readFileSync(new URL('../native/src/gfx/orbit_fixed_frame_gpu_tests.rs', import.meta.url), 'utf8');
  assert.match(fixed, /fn native_earth_overview_full_scene_ab_gpu/);
  assert.match(fixed, /AIR_NATIVE_EARTH_OVERVIEW_FULL_SCENE_AB/);
  assert.match(fixed, /earth_overview_full_scene_timed_cohort/);
  assert.match(fixed, /FULL_SCENE_ABBA/);
  assert.match(fixed, /full_scene_abba_paired_stage_medians/);
  assert.match(fixed, /FrameProfile::new_for_opt_in_qa/);
  assert.match(fixed, /take_submitted_intervals/);
  assert.match(fixed, /publish_frame_boundary/);
  assert.match(fixed, /requirements\(\)\.global_relief/);
  assert.match(fixed, /GPU stage totals \(median ms, not FPS\)/);
  const ab = fnBody(fixed, 'native_earth_overview_full_scene_ab_gpu');
  assert.match(ab, /OptionalKind::Reflections/);
  assert.match(ab, /for_scene_with_planet_relief_qa/);
  assert.match(ab, /follow_player/);
  assert.match(ab, /upload_terrain/);
  assert.match(ab, /local DEM precedence/);
  assert.match(ab, /assert_eq!\(\s*off_primary, on_primary/);
  assert.match(ab, /overview_geodetic_view\(\[0\.0, 0\.0, 1\.0\], ALT_E/);
  assert.match(ab, /ETOPO oracle/);
  assert.match(ab, /order=ABBA/);
  assert.match(ab, /pairΔ=/);
  assert.match(ab, /rawOffStages=/);
  assert.match(ab, /high_delta/);
  assert.match(ab, /not FPS/);
  assert.doesNotMatch(ab, /\bFPS\s*=/);
  assert.doesNotMatch(
    ab,
    /publication toggle must change primary G-buffers \(overview bound\)/,
  );
  const profile = readFileSync(new URL('../native/src/gfx/frame_profile.rs', import.meta.url), 'utf8');
  assert.match(profile, /fn new_for_opt_in_qa/);
  assert.match(profile, /fn take_submitted_intervals/);
});

test('QA Planet reuses the same shared overview specialization as Orbit', () => {
  const orbitRelief = profileRs.indexOf('} else if scene.kind() == GameSceneKind::Orbit');
  const planetQa = profileRs.indexOf('} else if scene.kind() == GameSceneKind::Planet');
  assert.ok(orbitRelief >= 0 && planetQa > orbitRelief);
  assert.match(profileRs, /Self::WorldDryRelief[\s\S]*planet_relief_qa/);
  assert.match(profileRs, /assert_eq!\(relief\["reliefSourceCapability"\], "overview-v1"\)/);
});

test('Orbit keeps load-time new_with_global_relief; QA Planet uses frame transaction', () => {
  const orbitBuffersStart = rendererRs.indexOf('fn prepare_replacement_scene_buffers');
  assert.ok(orbitBuffersStart >= 0);
  const orbitBuffers = rendererRs.slice(orbitBuffersStart, orbitBuffersStart + 500);
  assert.match(orbitBuffers, /GameSceneKind::Orbit[\s\S]*SceneBuffers::new_with_global_relief/);
  const planetTxStart = rendererRs.indexOf('fn prepare_planet_relief_frame_transaction');
  assert.ok(planetTxStart >= 0);
  const planetTx = rendererRs.slice(planetTxStart, planetTxStart + 900);
  assert.match(planetTx, /NativeReliefGenerationTransaction/);
  assert.doesNotMatch(planetTx, /SceneBuffers::new_with_global_relief/);
  assert.match(rendererRs, /publish_staged_relief_at_frame_boundary/);
  assert.match(rendererRs, /apply_global_relief_publication/);
});

test('QA Planet frame transaction stages before scene mutation and preserves local terrain upload', () => {
  const loadStart = rendererRs.indexOf('pub fn load_scene_with_actors');
  assert.ok(loadStart >= 0);
  const loadEnd = rendererRs.indexOf('\n    pub fn apply_settings', loadStart);
  assert.ok(loadEnd > loadStart);
  const load = rendererRs.slice(loadStart, loadEnd);
  const preparePlanet = load.indexOf('prepare_planet_relief_frame_transaction');
  const warmupSwap = load.indexOf('warmup_request_changed = request != self.requested_warmup');
  const replacementBuffers = load.indexOf('prepare_replacement_scene_buffers(');
  const sceneMutation = load.indexOf('self.scene_gpu_base = scene_gpu_base;');
  const warmupMutation = load.indexOf('self.requested_warmup = request;');
  assert.ok(preparePlanet >= 0 && warmupSwap > preparePlanet);
  assert.ok(replacementBuffers > warmupSwap && sceneMutation > replacementBuffers && warmupMutation > sceneMutation);
  const commitRelief = load.indexOf('commit_scene_global_relief');
  const terrainUpload = load.indexOf('p.terrain_packet()');
  assert.ok(commitRelief >= 0 && terrainUpload > commitRelief);
  const publishCall = rendererRs.indexOf('self.publish_staged_relief_at_frame_boundary(scene)');
  const captureView = rendererRs.indexOf('capture_view_with_eye_projection');
  assert.ok(publishCall >= 0 && captureView > publishCall);
  assert.match(load, /upload_terrain\([\s\S]*terrain::HEADER_FLOATS/s);
  assert.match(sceneBuffersRs, /upload_terrain/);
  assert.match(sceneBuffersRs, /global_relief: Option<ReliefSnapshot>/);
  assert.match(sceneBuffersRs, /apply_global_relief_publication/);
});

test('frame-boundary relief commit is not gated on global_relief_enabled', () => {
  const publishStart = rendererRs.indexOf('fn publish_staged_relief_at_frame_boundary');
  assert.ok(publishStart >= 0);
  const publish = rendererRs.slice(publishStart, publishStart + 600);
  assert.doesNotMatch(publish, /global_relief_enabled/);
});

test('absent local terrain still uses the disabled terrain header contract', () => {
  assert.match(rendererRs, /&\[0\.; terrain::HEADER_FLOATS\]/);
});

test('QA Planet packet read/validation failure falls back before WarmupRequest; Orbit stays fatal', () => {
  const loadStart = rendererRs.indexOf('pub fn load_scene_with_actors');
  assert.ok(loadStart >= 0);
  const loadEnd = rendererRs.indexOf('\n    pub fn apply_settings', loadStart);
  const load = rendererRs.slice(loadStart, loadEnd);
  const resolveCall = load.indexOf('resolve_warmup_profile_and_relief(');
  const warmupRequest = load.search(/let request = WarmupRequest \{[\s\S]*?profile,[\s\S]*?actors,/);
  assert.ok(resolveCall >= 0 && warmupRequest > resolveCall);

  const admitStart = rendererRs.indexOf('fn resolve_warmup_profile_and_relief_with_loader');
  assert.ok(admitStart >= 0);
  const admitEnd = rendererRs.indexOf('\n#[cfg(test)]', admitStart);
  assert.ok(admitEnd > admitStart);
  const admit = rendererRs.slice(admitStart, admitEnd);
  assert.match(admit, /for_scene_with_planet_relief_qa/);
  assert.match(admit, /let expected_radius = scene\.gravity_body_radius_f64\(\);/);
  assert.match(admit, /load_default_relief\(expected_radius\)/);
  assert.match(admit, /GameSceneKind::Planet[\s\S]*planet_relief_qa[\s\S]*ShaderProfile::WorldDry/);
  assert.match(admit, /Err\(error\) => return Err\(error\)/);
  assert.doesNotMatch(admit, /load_default_relief\([^)]+\)\?/);
  assert.match(rendererRs, /crate::world::default_relief::load_default_relief/);
  assert.match(rendererRs, /fn qa_planet_relief_packet_failure_falls_back_to_world_dry/);
  assert.match(rendererRs, /fn orbit_relief_packet_failure_stays_fatal/);
});
