import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {buildAtmosphereScalarQueryStage} from '../tools/helpers/atmosphere-scalar-query-stage.mjs';
const source=readFileSync(new URL('../docs/evidence/atmosphere-tiled-full-frame-20261112/budget-canonical-atmosphere.wgsl',import.meta.url),'utf8');
const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const selector=window.EngineWgslModuleSelector;
test('scalar wavefront keeps exact original intersection closure and excludes atmosphere',()=>{
  for(const tiled of [false,true]){
    const built=buildAtmosphereScalarQueryStage(source,{selector,tiled});
    assert.equal(built.controlBytes,tiled?32:16);
    assert.ok(!built.source.includes('fn integrateAtmosphereSegment'));
    assert.ok(!built.source.includes('fn atmosphereMain'));
    assert.ok(built.source.includes('fn intersectGlobalReliefDistance'));
    assert.ok(built.source.includes('intersectGravityBody(record.origin.xyz, record.direction.xyz)'));
    assert.ok(built.source.indexOf('reserved.w=0u')<built.source.indexOf('let epoch='));
    assert.match(built.source,/record.reserved.y != epoch/);
    assert.ok(built.source.includes('gid.y != 0u || gid.z != 0u'));
    assert.ok(built.source.includes('if (!(abs(result) <= 3.4e38)) { return; }'));
  }
});
