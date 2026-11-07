import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { restoreSceneBodyQueryHistory } from './helpers/scene-body-query-history.mjs';
import { restoreSolarZeroVisibilityHistory } from '../tools/solar-zero-visibility-fixture.mjs';
import { restoreSecondarySolarHistory } from './helpers/secondary-solar-history.mjs';

const {ray}=await loadRayTransport('glass');
const baseline=JSON.parse(readFileSync(new URL('./fixtures/scene-body-query-baseline.json',import.meta.url),'utf8'));
const compact=s=>s.replace(/\s+/g,'');
test('historical oracle reverses only exact result routing, with frozen original chunks',()=>{
  assert.equal(restoreSceneBodyQueryHistory(ray.createRaySceneWGSL()),compact(baseline.scene));
  assert.equal(restoreSceneBodyQueryHistory(restoreSolarZeroVisibilityHistory(restoreSecondarySolarHistory(ray.createRayShadingWGSL()))),compact(baseline.shading));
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
