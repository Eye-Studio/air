import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { restoreSceneBodyQueryHistory } from './helpers/scene-body-query-history.mjs';
import {
  REVIEWED_SINGLE_LAYER_ARRAY_MATERIAL_SHA256,
  stripBmngCrossLevelSceneCandidatesForHistory,
  undoBmngTerrainSampleArgOrder,
} from './helpers/planet-imagery-history.mjs';
import { restoreSolarZeroVisibilityHistory } from '../tools/solar-zero-visibility-fixture.mjs';

const { ray } = await loadRayTransport('glass');
const baseline = JSON.parse(readFileSync(new URL('./fixtures/scene-body-query-baseline.json', import.meta.url), 'utf8'));
const compact = s => s.replace(/\s+/g, '');

test('angular overview-parent grazing must not ship in production ray-scene', () => {
  const scene = ray.createRaySceneWGSL();
  assert.doesNotMatch(scene, /OVERVIEW_PARENT_GRAZING|overviewParentGroundLod/);
  assert.doesNotMatch(compact(scene), /sampleGroundTexture\(bodyN,photoFootprint,rd\)/);
  assert.match(compact(scene), /textureSampleLevel\(groundTexture,groundSampler,vec2f\(uTex,vTex\),0\.0\)/);
});

test('historical oracle reverses only exact result routing, with frozen original chunks', () => {
  const scene = restoreSceneBodyQueryHistory(stripBmngCrossLevelSceneCandidatesForHistory(
    undoBmngTerrainSampleArgOrder(ray.createRaySceneWGSL())));
  const old = compact(baseline.scene);
  const marker = 'fnintersectBox(';
  assert.equal(scene.split(marker).length, 2);
  assert.equal(old.split(marker).length, 2);
  const [material, geometry] = scene.split(marker);
  const [oldMaterial, oldGeometry] = old.split(marker);
  assert.equal(createHash('sha256').update(material).digest('hex'),
    REVIEWED_SINGLE_LAYER_ARRAY_MATERIAL_SHA256);
  const wrongOrder = stripBmngCrossLevelSceneCandidatesForHistory(
    undoBmngTerrainSampleArgOrder(ray.createRaySceneWGSL())).replace(
      'pixelUv, layer, lod', 'pixelUv, lod, layer');
  const wrongMaterial = compact(restoreSceneBodyQueryHistory(wrongOrder)).split(marker)[0];
  assert.notEqual(createHash('sha256').update(wrongMaterial).digest('hex'),
    REVIEWED_SINGLE_LAYER_ARRAY_MATERIAL_SHA256);
  assert.ok(oldMaterial.startsWith('fnsampleGroundTexture('));
  assert.equal(geometry, oldGeometry);
  assert.equal(restoreSceneBodyQueryHistory(restoreSolarZeroVisibilityHistory(ray.createRayShadingWGSL())), compact(baseline.shading));
});

test('changed root, water ownership and glass distance are not hidden by the inverse', () => {
  const scene = ray.createRaySceneWGSL(), shade = ray.createRayShadingWGSL();
  for (const changed of [scene.replace('SceneTraceResult(hit, tBody)', 'SceneTraceResult(hit, tBody + 1.0)'),
    scene.replace('opaque.bodyDistance', '0.0'), shade.replace('behindTrace.bodyDistance', '0.0'),
    shade.replace('reflectionTrace.bodyDistance', '0.0')]) {
    assert.throws(() => restoreSceneBodyQueryHistory(changed), /cannot be projected/);
  }
  assert.throws(() => restoreSceneBodyQueryHistory(scene + scene), /Duplicate/);
});