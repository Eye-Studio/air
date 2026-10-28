import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, ray, manifest, lightingBuilder, source } = await loadRayTransport('glass');
const stages = ['glass-prepare.wgsl', 'glass-expand.wgsl', 'glass-lighting.wgsl',
  'glass-solar-lighting.wgsl', 'glass-compose.wgsl'];
const fn = (code, name) => builder.functionRange(code, name).text;
const plain = value => JSON.parse(JSON.stringify(value));
const tiled = primaryWater => lightingBuilder.splitLightingStage(
  ray.createTiledGlassTransport(builder.generateGlassContinuations(source, { primaryWater })), 'glass');
const build = options => manifest.buildGlassTransportWGSL(ray, { maxSpheres: 32, ...options });
const dry = build({ primaryWater: false });
const wet = build({ primaryWater: true });
const wetDefault = build({});

const fullBaseLoad = /let\s+base\s*=\s*glassStageRecords\[recordIndex\]\.base\s*;/;
const indexedLegCount = /glassStageRecords\[recordIndex\]\.base\.legCount/;
const indexedLeg = /let\s+leg\s*=\s*glassStageRecords\[recordIndex\]\.base\.legs\[legIndex\]\s*;/;

test('WorldDry Expand indexes storage legCount and the active leg; no full 528-byte base load', () => {
  const main = fn(dry.files[stages[1]], 'glassMain');
  assert.doesNotMatch(main, fullBaseLoad);
  assert.match(main, /for \(var legIndex = 0u; legIndex < u32\(glassStageRecords\[recordIndex\]\.base\.legCount\); legIndex\+\+\)/);
  assert.match(main, indexedLeg);
  assert.match(main, /parents\[legIndex\]\.pathDist = dist/);
  assert.match(main, /parents\[legIndex\]\.skipAtm = skipAtm/);
  assert.match(main, /parents\[legIndex\]\.leaf = leaf/);
  assert.equal((main.match(/glassStageRecords\[recordIndex\]\.parents\[legIndex\]\.[^=\n]*=/g) || []).length, 3);
});

test('WorldDry local and solar lighting read base.legCount from storage; no full base load', () => {
  for (const [stage, helper] of [[stages[2], 'continuationLight'], [stages[3], 'continuationSolarLight']]) {
    const main = fn(dry.files[stage], 'glassMain');
    assert.doesNotMatch(main, fullBaseLoad);
    assert.doesNotMatch(main, /\.base\.legs\[/);
    assert.match(main, /if \(gid\.z >= 3u\) \{ return; \}/);
    assert.match(main, /let legIndex = gid\.z;/);
    assert.match(main, /if \(legIndex >= u32\(glassStageRecords\[recordIndex\]\.base\.legCount\)\) \{ return; \}/);
    assert.match(main, indexedLegCount);
    assert.ok(main.includes(`glassStageRecords[recordIndex].parents[legIndex].leaf.color = ${helper}(leaf, false);`));
    assert.equal((main.match(/glassStageRecords\[recordIndex\][^;\n]* = /g) || []).length, 1);
  }
});

test('dry indexed-base transform preserves 1104-byte ABI, stage order, Z3 and store ownership', () => {
  assert.equal(dry.manifest.bytesPerPixel, 1104);
  assert.equal(dry.manifest.recordType, 'GlassCompactPixel');
  assert.equal(dry.manifest.layouts.GlassCompactPixel.stride, 1104);
  assert.equal(dry.manifest.layouts.GlassStagePixel.stride, 528);
  assert.deepEqual(Object.keys(dry.files), stages);
  assert.deepEqual(plain(dry.manifest.stages), stages);
  assert.deepEqual(plain(dry.manifest.stageOrder), plain(wet.manifest.stageOrder));
  assert.deepEqual(plain(dry.manifest.binding), plain(tiled(false).manifest.binding));
  assert.deepEqual(plain(dry.manifest.tileABI), plain(tiled(false).manifest.tileABI));
  const prepare = fn(dry.files[stages[0]], 'glassMain');
  assert.match(prepare, /glassStageRecords\[recordIndex\]\.base = record/);
  assert.match(prepare, /glassStageRecords\[recordIndex\]\.base\.isGlass = 0\.0/);
  assert.doesNotMatch(prepare, /parents\[/);
  for (const stage of [stages[2], stages[3]]) {
    assert.match(fn(dry.files[stage], 'glassMain'), /gid\.z >= 3u/);
  }
  assert.match(fn(dry.files[stages[4]], 'glassMain'), /continuationComposeStored\(recordIndex\)/);
});

test('wet and default graphs retain full-base Expand/Lighting loads; dry transform does not rewrite them', () => {
  for (const graph of [wet, wetDefault, tiled(true)]) {
    assert.equal(graph.manifest.bytesPerPixel, 3024);
    assert.equal(graph.manifest.primaryWater, true);
    for (const stage of [stages[1], stages[2], stages[3]]) {
      const main = fn(graph.files[stage], 'glassMain');
      assert.match(main, fullBaseLoad);
      assert.match(main, /u32\(base\.legCount\)/);
    }
    const expand = fn(graph.files[stages[1]], 'glassMain');
    assert.match(expand, /continuationExpand\(base\.legs\[legIndex\]\)/);
    assert.doesNotMatch(expand, indexedLeg);
    assert.doesNotMatch(fn(graph.files[stages[2]], 'glassMain'), /gid\.z >= 3u/);
  }
  assert.deepEqual(plain(wet.files), plain(wetDefault.files));
  assert.deepEqual(plain(wet.files), plain(build({ primaryWater: true }).files));
  const input = tiled(false);
  const before = JSON.stringify(input.files);
  builder.compactOpaqueGlassTransport(input);
  assert.equal(JSON.stringify(input.files), before);
});
