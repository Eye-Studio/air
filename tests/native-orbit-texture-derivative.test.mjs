import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const textures = readFileSync(new URL('../native/src/gfx/textures.rs', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');
const derivative = readFileSync(
  new URL('../native/src/gfx/orbit_world_texture_derivative.rs', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n');
const rayInit = readFileSync(new URL('../native/src/gfx/ray_init.rs', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');

test('derivative AB stays behind env override or packaged assets subdir', () => {
  assert.match(derivative, /AIR_NATIVE_ORBIT_TEXTURE_DERIVATIVE/);
  assert.match(derivative, /assets\/orbit-world-texture-derivatives/);
  assert.match(derivative, /resolve_derivative_dir/);
  assert.match(derivative, /manifest\.json/);
  assert.match(derivative, /rgba\.bin.*no image decode/s);
  assert.match(derivative, /png.*package decode/s);
  assert.doesNotMatch(textures, /load_for_scene_orbit_derivative_ab[\s\S]*pub fn load_for_scene/);
});

test('ordinary load_for_scene path does not opt into derivative AB', () => {
  assert.match(textures, /OrbitWorldLoadMode::AuthoredJpegOnly/);
  assert.match(textures, /OrbitWorldLoadMode::DerivativePreferJpegFallback/);
  assert.match(textures, /load_for_scene_orbit_derivative_require_hits/);
  assert.match(rayInit, /if world_derivative_supported\(request\)\s*\{\s*DecodedSceneTextures::load_for_scene_orbit_derivative_ab\(/);
  assert.match(rayInit, /else\s*\{\s*DecodedSceneTextures::load_for_scene\(/);
  assert.doesNotMatch(rayInit, /load_for_scene_orbit_derivative_require_hits/);
});

test('valid derivative hit avoids redundant PNG decode in loader', () => {
  assert.match(derivative, /try_load_slot_from_derivative/);
  assert.match(derivative, /DerivativeHitKind::PackagePng/);
  assert.match(textures, /DerivativeLoadOutcome::Hit/);
  assert.match(textures, /reject_unless_package_png/);
  assert.doesNotMatch(
    textures,
    /DerivativeLoadOutcome::Hit[\s\S]{0,200}decode_image_path\(&png_path/,
  );
});
