import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { builder, result } = await loadRayTransport('glass');
const entry = name => builder.functionRange(result.files[name], 'glassMain').text;

test('glass preparation writes only complete base; parents keep expand ownership', () => {
  const prepare = entry('glass-prepare.wgsl');
  assert.match(prepare, /var record: GlassStagePixel;/);
  assert.match(prepare, /glassStageRecords\[recordIndex\]\.base = record;/);
  assert.doesNotMatch(prepare, /glassStageRecords\[recordIndex\] =|\.parents\[/);
  for (const name of ['glass-expand.wgsl', 'glass-lighting.wgsl']) {
    const body = entry(name);
    assert.match(body, /if \(base\.isGlass < 0\.5\) \{ return; \}/);
    assert.match(body, /legIndex < u32\(base\.legCount\)/);
  }
  assert.match(entry('glass-expand.wgsl'),
    /glassStageRecords\[recordIndex\]\.parents\[legIndex\] = continuationExpand\(base\.legs\[legIndex\]\);/);
  assert.match(builder.functionRange(result.helpersWGSL, 'continuationExpand').text,
    /var parent: GlassContinuationParent;/);
  assert.match(entry('glass-compose.wgsl'), /if \(glassStageRecords\[recordIndex\]\.base\.isGlass > 0\.5\)/);
});

test('record ABI, used-parent bounds and output flow remain intact', () => {
  const layout = result.manifest.layouts.GlassContinuationPixel;
  assert.equal(layout.stride, 3024);
  assert.equal(layout.members.find(member => member.name === 'parents').offset, 528);
  const compose = builder.functionRange(result.helpersWGSL, 'continuationCompose').text;
  assert.match(compose, /legIndex < u32\(record\.base\.legCount\)/);
  assert.match(compose, /record\.parents\[legIndex\]/);
  assert.match(entry('glass-compose.wgsl'), /textureStore\(fxScratch, pixel, vec4f\(color, packAtmosphereDistance\(atmosphereDist\)\)\)/);
  assert.match(entry('glass-compose.wgsl'), /textureLoad\(litColor, pixel\)\.rgb/);
});

test('native assembly loads shared water/motion dependencies and tracks wave changes', () => {
  const assembly = readFileSync(resolve(root, 'native/tools/assemble-shaders.mjs'), 'utf8');
  for (const dependency of ['engine/water/wave-model.js', 'shaders/webgpu/ray-water.js',
    'shaders/webgpu/ray-motion.js']) assert.ok(assembly.includes(dependency), dependency);
  assert.match(assembly, /registerWaterSecondaryGeometry\(ctx\.window\)/);
  const build = readFileSync(resolve(root, 'native/build.rs'), 'utf8');
  assert.match(build, /rerun-if-changed=\.\.\/engine\/water(?:\/wave-model\.js)?/);
});
