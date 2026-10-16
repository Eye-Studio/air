import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { builder, result } = await loadRayTransport('glass');
const entry = name => builder.functionRange(result.files[name], 'glassMain').text;

test('glass preparation writes complete active base or inactive marker; parents keep expand ownership', () => {
  const prepare = entry('glass-prepare.wgsl');
  assert.match(prepare, /if \(hit\.t >= 0\.0 && hit\.isRing > 0\.5\)/);
  assert.match(prepare, /let record = glassStagePrepare\(camPos, rd, hit\);/);
  assert.match(prepare, /glassStageRecords\[recordIndex\]\.base = record;/);
  assert.match(prepare, /\} else \{\s*glassStageRecords\[recordIndex\]\.base\.isGlass = 0\.0;\s*\}/);
  assert.equal(prepare.split('glassStageRecords[recordIndex].base = record;').length, 2);
  assert.doesNotMatch(prepare, /glassStageRecords\[recordIndex\] =|\.parents\[/);
  for (const name of ['glass-expand.wgsl', 'glass-lighting.wgsl']) {
    const body = entry(name);
    const marker = 'if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }';
    const count = 'let legCount = u32(glassStageRecords[recordIndex].base.legCount);';
    assert.ok(body.indexOf(marker) >= 0);
    assert.ok(body.indexOf(count) > body.indexOf(marker));
    assert.match(body, /legIndex < legCount/);
  }
  assert.match(entry('glass-expand.wgsl'),
    /continuationExpandSparse\(recordIndex, legIndex, glassStageRecords\[recordIndex\]\.base\.legs\[legIndex\], legIndex == 0u\);/);
  assert.match(builder.functionRange(result.helpersWGSL, 'continuationExpand').text,
    /var parent: GlassContinuationParent;/);
  assert.match(entry('glass-compose.wgsl'), /if \(glassStageRecords\[recordIndex\]\.base\.isGlass > 0\.5\)/);
});

test('inactive preload guard preserves the original predicate and active body', () => {
  const originalBodies = {
    'glass-expand.wgsl': 'cc0d560ead5ea50978fd38e64857e5763f387aa729682ed4ee9a4d51d2f82085',
    'glass-lighting.wgsl': 'a9e9259036ea02a85e412ea9ca4bd708e2c0b531d149deeb40a44d7c4d268e14',
  };
  for (const name of ['glass-expand.wgsl', 'glass-lighting.wgsl']) {
    const body = entry(name);
    assert.equal(body.split('if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }').length, 2);
    assert.doesNotMatch(body, /base\.isGlass (?:>=|<=|>)|!\(.*isGlass/);
    assert.ok(body.indexOf('recordIndex >= arrayLength(&glassStageRecords)')
      < body.indexOf('glassStageRecords[recordIndex].base.isGlass'));
    // Reconstruct the frozen value-load body without changing its golden hash.
    const active = body.replace('  if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }\n', '')
      .replace(/\r/g, '');
    const valueBody = active
      .replace('continuationExpandSparse(recordIndex, legIndex, glassStageRecords[recordIndex].base.legs[legIndex], legIndex == 0u);',
        'glassStageRecords[recordIndex].parents[legIndex] = continuationExpandPrepared(glassStageRecords[recordIndex].base.legs[legIndex], legIndex == 0u);')
      .replace('let legCount = u32(glassStageRecords[recordIndex].base.legCount);', 'let base = glassStageRecords[recordIndex].base;')
      .replace('legIndex < legCount', 'legIndex < u32(base.legCount)')
      .replace('continuationExpandPrepared(glassStageRecords[recordIndex].base.legs[legIndex], legIndex == 0u)', 'continuationExpand(base.legs[legIndex])');
    assert.equal(createHash('sha256').update(valueBody).digest('hex'), originalBodies[name]);
  }
  // The active producer remains complete; inactive consumers read only marker.
  assert.match(entry('glass-prepare.wgsl'), /glassStageRecords\[recordIndex\]\.base = record;/);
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
