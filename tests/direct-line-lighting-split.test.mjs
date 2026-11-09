import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {installRocketCompileCandidates} from '../tools/helpers/rocket-compile-candidates.mjs';
const h=await loadRayTransport('direct'),params={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,
 primaryWater:false,globalRelief:true,lineLighting:true,cloudTransport:false,pruneStageFunctions:false};
const original=h.manifest.buildDirectTransportWGSL(h.ray,params);
installRocketCompileCandidates(h.window);h.lightingBuilder=h.window.EngineLightingStageBuilder;
const split=h.lightingBuilder.splitDirectLineLighting(original);
const fn=(code,name)=>h.builder.functionRange(code,name).text;
test('explicit dry finite-light split adds one bounded scratch vector and preserves default graph',()=>{
 assert.equal(original.manifest.bytesPerPixel,16);assert.equal(split.manifest.bytesPerPixel,32);
 assert.equal(split.manifest.layouts.DirectCompactPixel.members.find(m=>m.name==='lineColor').offset,16);
 assert.equal(Object.keys(original.files).length,5);assert.equal(Object.keys(split.files).length,6);
 assert.deepEqual(Array.from(split.manifest.stageOrder),['prepare','lineLighting','lighting','solarVisibility','solarLighting','compose']);
 assert.deepEqual(split.manifest.tileABI,original.manifest.tileABI);
 assert.match(fn(split.files['direct-prepare.wgsl'],'directMain'),/DirectCompactPixel\(color, 1.0, vec4f\(0.0\)\)/);
 for(const bytes of split.manifest.memoryExamples)assert.equal(bytes.bytes,bytes.width*bytes.height*32);
});
test('finite term keeps canonical light/shadow functions; local stage no longer depends on them',()=>{
 const select=h.window.EngineWgslModuleSelector.selectStageModuleSource;
 const line=select(split.files['direct-line-lighting.wgsl'],'directMain');
 const local=select(split.files['direct-lighting.wgsl'],'directMain');
 for(const name of ['shadeLineLights','lineLightIrradiance','lineLightSampleVisibility','sphereLineLightVisibilityAnalytic',
  'boxLineLightVisibilityAnalytic','characterLineLightVisibilityAnalytic'])
  assert.equal(fn(line,name),fn(original.files['direct-lighting.wgsl'],name));
 assert.doesNotMatch(local,/fn (shadeLineLights|lineLightIrradiance|lineLightSampleVisibility)\(/);
 assert.doesNotMatch(line,/fn (headlampShadow|shadeLocalInternal|shadeSolarInternal)\(/);
 assert.match(fn(local,'shadeLocalInternal'),/outCol = outCol \+ lineColor;/);
 assert.match(fn(line,'directFiniteLight'),/if \(hit.emission > 0.001\) \{ return vec3f\(0.0\); \}/);
});
test('all six stages preserve bounds and primary data; malformed or repeated split rejects',()=>{
 for(const code of Object.values(split.files)){
  const main=fn(code,'directMain');assert.ok(main.indexOf('arrayLength')<main.indexOf('loadPrimaryHit'));
  for(const marker of ['let pixel = glassTilePixel(gid)','let recordIndex = glassTileRecordIndex(gid)',
   'let hit = loadPrimaryHit(pixel)','let camPos = uCamPos()'])assert.ok(main.includes(marker));
 }
 assert.throws(()=>h.lightingBuilder.splitDirectLineLighting(split));
 assert.throws(()=>h.lightingBuilder.splitDirectLineLighting({...original,manifest:{...original.manifest,primaryWater:true}}));
 const broken=structuredClone(original),local=fn(broken.files['direct-lighting.wgsl'],'shadeLocalInternal');
 broken.files['direct-lighting.wgsl']=broken.files['direct-lighting.wgsl'].replace(local,local.replace('if (lineLightCount() > 0)','if (lineLightCount() > 1)'));
 assert.throws(()=>h.lightingBuilder.splitDirectLineLighting(broken),/boundary/);
});
