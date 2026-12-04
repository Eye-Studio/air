import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('..', import.meta.url);
const assembler = readFileSync(new URL('native/tools/assemble-shaders.mjs', root), 'utf8').replaceAll('\r\n', '\n');
const declarations = assembler.slice(assembler.indexOf('const MAX_SPHERES ='), assembler.indexOf('function resolveOutDir'));
const catalog = JSON.parse(vm.runInNewContext(
  `${declarations}\nJSON.stringify([{id: 'full', params: DEFAULT_PARAMS}, ...NATIVE_PROFILES])`,
));

const shaderProfile = readFileSync(new URL('native/src/gfx/shader_profile.rs', root), 'utf8').replaceAll('\r\n', '\n');
const rocketRs = readFileSync(new URL('native/src/rocket.rs', root), 'utf8').replaceAll('\r\n', '\n');
const renderer = readFileSync(new URL('native/src/gfx/renderer.rs', root), 'utf8').replaceAll('\r\n', '\n');
const sceneMod = readFileSync(new URL('native/src/scene/mod.rs', root), 'utf8').replaceAll('\r\n', '\n');

test('native dry-lit profile is exported for Rocket without full fallback', () => {
  const lit = catalog.find((entry) => entry.id === 'world-dry-lit');
  assert.ok(lit);
  assert.deepEqual(lit.params, {
    maxSpheres: 32,
    worldGeometry: true,
    primaryWater: false,
    lineLighting: true,
    orbitalGeometry: false,
  });
  assert.match(shaderProfile, /WorldDryLit/);
  assert.match(shaderProfile, /scene\.kind\(\) == GameSceneKind::Rocket[\s\S]*?Self::WorldDryLit/);
  assert.match(shaderProfile, /WorldDryLit => "world-dry-lit"/);
  assert.doesNotMatch(shaderProfile, /GameSceneKind::Rocket,\s*ShaderProfile::WorldDry\)/);
});

test('Rocket uses shared RocketPlume lights and renderer pack before upload', () => {
  assert.match(rocketRs, /plume\.lights\(/);
  assert.match(rocketRs, /plume_lights:/);
  assert.doesNotMatch(rocketRs, /rocket-exhaust-lighting/);
  assert.match(renderer, /pack_plume_exhaust_lights/);
  assert.match(renderer, /line_light_count = scene_gpu\.line_light_count/);
  const renderFn = renderer.slice(renderer.indexOf('pub fn render('));
  assert.ok(renderFn.indexOf('pack_plume_exhaust_lights') < renderFn.indexOf('scene_buffers.upload'));
  assert.match(sceneMod, /pub fn pack_plume_exhaust_lights/);
  assert.match(sceneMod, /MAX_LINE_LIGHTS/);
  assert.match(sceneMod, /f32_pack_component/);
});