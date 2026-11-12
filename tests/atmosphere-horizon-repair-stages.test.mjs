import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {buildAtmosphereHorizonRepairStages as build,horizonPredicate} from '../tools/helpers/atmosphere-horizon-repair-stages.mjs';
const source=readFileSync(new URL('../docs/evidence/atmosphere-tiled-full-frame-20261112/budget-canonical-atmosphere.wgsl',import.meta.url),'utf8');
const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const selector=window.EngineWgslModuleSelector;

test('fast reachable closure has no terrain solver; canonical repair keeps original functions',()=>{
  const stages=build(source,{selector});
  assert.doesNotMatch(selector.maskStageComments(stages.fastResolve),/\bintersect(?:GravityBody|GlobalReliefDistance)\s*\(/);
  assert.ok(selector.functionRange(stages.repair,'intersectGravityBody'));
  for(const name of ['applyProEffectsAtmos','integrateAtmosphereSegmentBounded','intersectGlobalReliefDistance'])
    assert.equal(selector.functionRange(stages.repair,name).text,selector.functionRange(source,name).text);
  assert.ok(selector.functionRange(stages.fastResolve,'applyProEffectsAtmos').text.includes('atmosphereLayer = integrateAtmosphereSegmentBounded('));
  assert.ok(stages.fastResolve.includes(`if (!(${horizonPredicate}))`));
});

test('gather initializes base metadata before any rays, including zero-request paths',()=>{
  const stages=build(source,{selector}),main=selector.functionRange(stages.gather,'atmosphereMain').text;
  assert.ok(main.indexOf('records[qaHorizonSlot]=')<main.indexOf('let baseUv'));
  assert.match(main,/vec4u\(vec2u\(pixel\),0u,0u\),vec4u\(0u,qaRequestGatherControl.epoch,0u,0u\)/);
  assert.match(selector.functionRange(stages.gather,'qaRequestGatherPublish').text,/vec4f\(origin, 0.0\)/);
  assert.match(main,/uEyeOffsetX\(\) != 0.0/);
  assert.match(main,/uResolution\(\) != vec2f\(dims\)/);
});

test('miss marks normal 1 flag, repair skips only current zero marker and reads original input',()=>{
  const stages=build(source,{selector});
  const miss=selector.functionRange(stages.fastResolve,'qaHorizonMiss').text;
  assert.match(miss,/origin.w=1.0/);assert.match(miss,/return 0.0/);
  assert.doesNotMatch(miss,/bitcast/);
  const repair=selector.functionRange(stages.repair,'atmosphereMain').text;
  assert.match(repair,/marker.reserved.y == qaRequestGatherControl.epoch/);
  assert.match(repair,/marker.identity.xy == vec2u\(pixel\)/);
  assert.match(repair,/marker.origin.w == 0.0/);
  assert.match(repair,/textureLoad\(fxTemp, pixel\)/);
  assert.match(repair,/applyProEffectsAtmos\(rd, hit, color, hit.t, true\)/);
  assert.doesNotMatch(repair,/records\[qaHorizonSlot\]=/);
});

test('source pin rejects drift and transformed input',()=>{
  assert.throws(()=>build(source+'\n',{selector}),/pin mismatch/);
  assert.throws(()=>build(source.replace('< 0.1','<= 0.1'),{selector}),/pin mismatch/);
  assert.throws(()=>build(build(source,{selector}).fastResolve,{selector}),/pin mismatch/);
});

test('repair has no publisher and preserves every reachable canonical helper',()=>{
  const stages=build(source,{selector});
  const masked=selector.maskStageComments(stages.repair);
  assert.doesNotMatch(masked,/\bqaRequestGatherPublish\s*\(/);
  for(const match of masked.matchAll(/\bfn\s+(\w+)\s*\(/g)){
    const name=match[1];if(name==='atmosphereMain'||name.startsWith('qaHorizon'))continue;
    assert.equal(selector.functionRange(stages.repair,name).text,selector.functionRange(source,name).text,name);
  }
  const fallback=selector.functionRange(stages.fastResolve,'qaAtmosphereQueryFallback').text;
  assert.match(fallback,/return qaHorizonMiss\(ro,rd\)/);
  assert.equal((fallback.match(/atomicAdd/g)||[]).length,1);
});

test('base marker lifetime reasoning includes zero requests, live slot zero and repair flags',()=>{
  // Mirror only metadata ownership, not WGSL arithmetic or execution qualification.
  const pixel=[17,3],epoch=9;
  const initialize=()=>({pixel:[...pixel],epoch,flag:0,ray:null});
  const needsRepair=marker=>!(marker.epoch===epoch&&marker.pixel[0]===pixel[0]&&marker.pixel[1]===pixel[1]&&marker.flag===0);
  const zeroRequests=initialize();assert.equal(needsRepair(zeroRequests),false);
  const live=initialize();live.ray=[1,2,3,4,5,6];live.flag=0;
  const ray=[...live.ray];live.flag=1;
  assert.equal(needsRepair(live),true);assert.deepEqual(live.ray,ray);
  for(const marker of [{...live,flag:NaN},{...live,flag:0,epoch:8},{...live,flag:0,pixel:[18,3]}])
    assert.equal(needsRepair(marker),true);
});
