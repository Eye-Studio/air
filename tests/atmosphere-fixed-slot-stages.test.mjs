import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {buildAtmosphereFixedSlotStages} from '../tools/helpers/atmosphere-fixed-slot-stages.mjs';
const source=readFileSync(new URL('../docs/evidence/atmosphere-tiled-full-frame-20261112/budget-canonical-atmosphere.wgsl',import.meta.url),'utf8');
const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const selector=window.EngineWgslModuleSelector;
test('fixed-slot gather omits only retained Sun query; resolve reads exact records with canonical fallback',()=>{
  const built=buildAtmosphereFixedSlotStages(source,{selector});
  const segment=selector.functionRange(built.gather,'integrateAtmosphereSegmentBounded').text;
  assert.ok(segment.includes('qaRequestGatherPublish('));
  assert.ok(!segment.includes('intersectGravityBody(samplePos + sunUp'));
  assert.ok(segment.includes('let bodyHit = intersectGravityBody('));
  const query=selector.functionRange(built.query,'qaAtmosphereScalarQueries').text;
  assert.ok(!query.includes('atomicLoad(&qaRequestGatherControl.admitted)'));
  assert.ok(query.includes('record.reserved.x != slot'));
  const resolve=selector.functionRange(built.resolve,'qaAtmosphereResolvedQuery').text;
  for(const check of ['record.reserved.w != epoch','record.reserved.x != ordinal','record.identity.z != sample',
    'bitcast<vec3u>(record.origin.xyz)','bitcast<vec3u>(record.direction.xyz)','abs(value) <= 3.4e38'])assert.ok(resolve.includes(check));
  assert.ok(selector.functionRange(built.resolve,'qaAtmosphereQueryFallback').text.includes('return intersectGravityBody(ro,rd)'));
  assert.ok(!built.resolve.includes('fn qaRequestGatherPublish'));
});
