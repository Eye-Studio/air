import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const profileRs = readFileSync(new URL('../native/src/gfx/shader_profile.rs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const rendererRs = readFileSync(new URL('../native/src/gfx/renderer.rs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const sceneBuffersRs = readFileSync(new URL('../native/src/gfx/scene_buffers.rs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('ordinary Planet stays world-dry unless AIR_PLANET_GLOBAL_RELIEF=1', () => {
  assert.match(profileRs, /AIR_PLANET_GLOBAL_RELIEF/);
  assert.match(profileRs, /fn planet_global_relief_qa_enabled\(\)/);
  assert.match(profileRs, /for_scene_with_planet_relief_qa/);
  assert.match(profileRs, /GameSceneKind::Planet[\s\S]*planet_relief_qa[\s\S]*WorldDryRelief/);
  assert.match(profileRs, /\(GameSceneKind::Planet, ShaderProfile::WorldDry\)/);
});

test('QA Planet reuses the same shared overview specialization as Orbit', () => {
  const orbitRelief = profileRs.indexOf('} else if scene.kind() == GameSceneKind::Orbit');
  const planetQa = profileRs.indexOf('} else if scene.kind() == GameSceneKind::Planet');
  assert.ok(orbitRelief >= 0 && planetQa > orbitRelief);
  assert.match(profileRs, /Self::WorldDryRelief[\s\S]*planet_relief_qa/);
  assert.match(profileRs, /assert_eq!\(relief\["reliefSourceCapability"\], "overview-v1"\)/);
});

test('renderer admits embedded global relief from profile capability while preserving local terrain upload', () => {
  const reliefLoad = rendererRs.indexOf('if profile.capabilities().global_relief');
  const terrainUpload = rendererRs.indexOf('p.terrain_packet()');
  assert.ok(reliefLoad >= 0 && terrainUpload > reliefLoad);
  assert.match(rendererRs, /load_default_relief\(scene\.gravity_body_radius_f64\(\)\)/);
  assert.match(rendererRs, /SceneBuffers::new_with_global_relief/);
  assert.match(rendererRs, /upload_terrain\([\s\S]*terrain::HEADER_FLOATS/s);
  assert.match(sceneBuffersRs, /upload_terrain/);
  assert.match(sceneBuffersRs, /global_relief: Option<ReliefSnapshot>/);
});

test('absent local terrain still uses the disabled terrain header contract', () => {
  assert.match(rendererRs, /&\[0\.; terrain::HEADER_FLOATS\]/);
});

test('QA Planet packet read/validation failure falls back before WarmupRequest; Orbit stays fatal', () => {
  const admitStart = rendererRs.indexOf('fn resolve_warmup_profile_and_relief');
  assert.ok(admitStart >= 0);
  const admit = rendererRs.slice(admitStart, admitStart + 1800);
  assert.match(admit, /for_scene_with_planet_relief_qa/);
  assert.match(admit, /load_default_relief\(scene\.gravity_body_radius_f64\(\)\)/);
  assert.match(admit, /GameSceneKind::Planet[\s\S]*planet_relief_qa[\s\S]*ShaderProfile::WorldDry/);
  assert.match(admit, /Err\(error\) => return Err\(error\)/);
  assert.doesNotMatch(rendererRs, /load_default_relief\(scene\.gravity_body_radius_f64\(\)\)\?/);
  assert.match(rendererRs, /fn qa_planet_relief_packet_failure_falls_back_to_world_dry/);
  assert.match(rendererRs, /fn orbit_relief_packet_failure_stays_fatal/);
});