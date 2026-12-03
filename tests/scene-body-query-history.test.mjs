import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { restoreSceneBodyQueryHistory } from './helpers/scene-body-query-history.mjs';
import { undoBmngTerrainSampleArgOrder } from './helpers/planet-imagery-history.mjs';
import { restoreSolarZeroVisibilityHistory } from '../tools/solar-zero-visibility-fixture.mjs';

const {ray}=await loadRayTransport('glass');
const baseline=JSON.parse(readFileSync(new URL('./fixtures/scene-body-query-baseline.json',import.meta.url),'utf8'));
const compact=s=>s.replace(/\s+/g,'');
test('historical oracle reverses only exact result routing, with frozen original chunks',()=>{
  const scene=restoreSceneBodyQueryHistory(undoBmngTerrainSampleArgOrder(ray.createRaySceneWGSL()));
  const old=compact(baseline.scene);
  const marker='fnintersectBox(';
  assert.equal(scene.split(marker).length,2);
  assert.equal(old.split(marker).length,2);
  const [material,geometry]=scene.split(marker), [oldMaterial,oldGeometry]=old.split(marker);
  // Body-query routing does not rewrite the reviewed BMNG photo block; only the layer/lod sample order is normalized.
  assert.equal(createHash('sha256').update(material).digest('hex'),
    '2c488e49ec3efa5cedca3c8eccfc749b91027fe619e4ecba7dccff91e18bf5af');
  const wrongOrder = undoBmngTerrainSampleArgOrder(ray.createRaySceneWGSL()).replace(
    'BMNG_TERRAIN_ACTIVE_LAYER, lod', 'lod, BMNG_TERRAIN_ACTIVE_LAYER');
  const wrongMaterial = compact(restoreSceneBodyQueryHistory(wrongOrder)).split(marker)[0];
  assert.notEqual(createHash('sha256').update(wrongMaterial).digest('hex'),
    '2c488e49ec3efa5cedca3c8eccfc749b91027fe619e4ecba7dccff91e18bf5af');
  assert.ok(oldMaterial.startsWith('fnsampleGroundTexture('));
  assert.equal(geometry,oldGeometry);
  assert.equal(restoreSceneBodyQueryHistory(restoreSolarZeroVisibilityHistory(ray.createRayShadingWGSL())),compact(baseline.shading));
});
test('changed root, water ownership and glass distance are not hidden by the inverse',()=>{
  const scene=ray.createRaySceneWGSL(),shade=ray.createRayShadingWGSL();
  for(const changed of [scene.replace('SceneTraceResult(hit, tBody)','SceneTraceResult(hit, tBody + 1.0)'),
    scene.replace('opaque.bodyDistance','0.0'),shade.replace('behindTrace.bodyDistance','0.0'),
    shade.replace('reflectionTrace.bodyDistance','0.0')]){
    assert.throws(()=>restoreSceneBodyQueryHistory(changed),/cannot be projected/);
  }
  assert.throws(()=>restoreSceneBodyQueryHistory(scene+scene),/Duplicate/);
});
