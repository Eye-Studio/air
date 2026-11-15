import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createRasterSeedDispatches,rasterSeedLayoutEntries} from '../shaders/webgpu/raster-seed-dispatch.mjs';
const h=await loadRayTransport('glass'),window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const selector=window.EngineWgslModuleSelector,canonical=h.manifest.buildRayPassWGSL(h.ray,'trace',{maxSpheres:32,worldGeometry:true,globalRelief:true,
  orbitalGeometry:false,primaryWater:false,dryWaterSource:true,cloudTransport:false,lineLighting:false,pruneStageFunctions:false});
const modules=createRasterSeedDispatches(canonical,selector);
test('disjoint stages use byte-identical seed validity/decoder and retain canonical fallback arithmetic',()=>{
  assert.equal(modules.metadataBytes,224);
  for(const name of ['rasterSeedValid','rasterTerrainSeedAt'])assert.equal(selector.functionRange(modules.covered,name).text,selector.functionRange(modules.fallback,name).text);
  assert.ok(!modules.covered.includes('fn intersectGlobalReliefDistance('));assert.ok(modules.fallback.includes('fn intersectGlobalReliefDistance('));
  assert.equal(selector.functionRange(modules.fallback,'traceScene').text,selector.functionRange(canonical,'traceScene').text);
  const main=selector.functionRange(modules.fallback,modules.fallbackEntry).text.replace('fn traceRasterFallbackMain(','fn traceMain(')
    .replace('  let seed = rasterTerrainSeedAt(pixel,dims);\n  if(rasterSeedValid(seed)){return;}\n','');
  assert.equal(main,selector.functionRange(canonical,'traceMain').text);
  assert.deepEqual(rasterSeedLayoutEntries().slice(1).map(e=>e.texture.sampleType),Array(3).fill('unfilterable-float'));
});
test('conflicting group2 and primary-entry drift reject before pipeline creation',()=>{
  assert.throws(()=>createRasterSeedDispatches(canonical+'\n// @group(2)',selector),/Exclusive/);
  assert.throws(()=>createRasterSeedDispatches(canonical.replace('  let hit = traceScene(camPos, rd);','  let hit = makeHit();'),selector),/drift/);
});
const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('both actual full-scene covered/fallback modules compile in Naga',{skip:!existsSync(validator)},()=>{
  for(const name of ['covered','fallback']){const r=spawnSync(validator,[],{input:modules[name],encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(r.error);assert.equal(r.status,0,r.stderr||r.stdout);}
});
