import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { restoreSceneBodyQueryHistory } from './helpers/scene-body-query-history.mjs';
import { restoreSolarZeroVisibilityHistory } from '../tools/solar-zero-visibility-fixture.mjs';

const {ray}=await loadRayTransport('glass');
const baseline=JSON.parse(readFileSync(new URL('./fixtures/scene-body-query-baseline.json',import.meta.url),'utf8'));
const compact=s=>s.replace(/\s+/g,'');
test('historical oracle reverses only exact result routing, with frozen original chunks',()=>{
  const scene=restoreSceneBodyQueryHistory(ray.createRaySceneWGSL());
  const old=compact(baseline.scene);
  const marker='fnintersectBox(';
  assert.equal(scene.split(marker).length,2);
  assert.equal(old.split(marker).length,2);
  const [material,geometry]=scene.split(marker), [oldMaterial,oldGeometry]=old.split(marker);
  // Verified a3d118fbb material prefix; the geometry must remain byte-identical.
  assert.equal(createHash('sha256').update(material).digest('hex'),
    '04939ee34de724975d04525cc532f6cc40ad6d50d029f78e116b9c2cf56fa5af');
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
