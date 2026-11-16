import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../tools/rocket-rhi-frame-gpu.mjs',import.meta.url),'utf8');
function mode(env){
  const start=source.indexOf("  assert.ok(process.env.AIR_EXACT_TERRAIN_CACHE_RHI"),end=source.indexOf('  assert.ok(process.env.AIR_SEEDED_TERRAIN_RHI',start);
  assert.ok(start>0&&end>start);
  return new Function('assert','process',source.slice(start,end)+'return exactTerrainRhi;')(assert,{env});
}
test('cache QA is explicit, camera-resident and excludes other experiments before acquisition',()=>{
  assert.equal(mode({}),false);assert.equal(mode({AIR_EXACT_TERRAIN_CACHE_RHI:'1',AIR_ROCKET_CAMERA_RESIDENCY:'1'}),true);
  assert.throws(()=>mode({AIR_EXACT_TERRAIN_CACHE_RHI:'bad'}));assert.throws(()=>mode({AIR_EXACT_TERRAIN_CACHE_RHI:'1'}));
  for(const key of ['AIR_SEEDED_TERRAIN_RHI','AIR_CONFORMING_TERRAIN_RHI','AIR_TERRAIN_ADAPTIVE_RHI','AIR_PRIMARY_SKY_VIEW'])
    assert.throws(()=>mode({AIR_EXACT_TERRAIN_CACHE_RHI:'1',AIR_ROCKET_CAMERA_RESIDENCY:'1',[key]:'1'}));
});
test('warm hook uses lifecycle helper and actual scene fields, not raster seed ownership',()=>{
  assert.ok(source.includes('exactEncoder=inputs.encoder;return exactTerrainQa.encodeWarmPrimary(inputs)'));
  assert.ok(source.includes('exactSceneFields.get(request.sceneBindGroup)'));
  assert.ok(source.includes("assert.ok(field,'Actual scene field binding required')"));
  assert.ok(source.includes('exactTerrainQa.afterWarmSubmit(validation)'));
  assert.ok(source.includes('exactSubmitObserver.wasSubmitted(exactEncoder)'));
  assert.ok(source.includes("exactTerrainQa.status().warmState==='encoded'"));
  assert.ok(source.includes('await exactTerrainQa.discardWarm()'));
  assert.ok(source.includes('await exactTerrainQa.dispose()'));
});
test('complete-frame protocol retains bounded cold fill, reference, ABBAAB and explicit scope limits',()=>{
  const start=source.indexOf('      if(exactTerrainRhi){'),end=source.indexOf('      if(seededPrimary){',start),code=source.slice(start,end);
  assert.ok(start>0&&end>start);assert.ok(code.includes('maxAdvances:4'));
  assert.ok(code.includes('let stepLimit = 32768;'));assert.ok(code.includes('sequence=[false,true,true,false,false,true]'));
  assert.ok(code.includes("entryPoint:'exactTerrainReferenceMain'"));
  assert.ok(code.includes('Private reference must not poison original trace observation'));
  assert.ok(code.includes("save('exact-terrain-original.wgsl',actual.source)"));
  assert.ok(code.includes('coldTotalWallMs:prepareWallMs+coldWallMs'));
  assert.ok(code.includes('i<8'));assert.ok(code.includes('i<16'));
  assert.ok(code.includes('sunPair.reference.sha256===sunPair.candidate.sha256'));
  assert.ok(code.includes('performanceAccepted:false,ordinaryAccepted:false'));
  assert.ok(code.includes('Cache and bounded-extended reference images must match'));
  const owner=source.slice(source.lastIndexOf('const result=await runOwnedProcess'));
  assert.doesNotMatch(owner,/AIR_EXACT_TERRAIN_CACHE_RHI/);assert.match(owner,/:480000/);
});
