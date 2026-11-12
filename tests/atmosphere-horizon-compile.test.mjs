import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {prepareFixedSlotSources} from '../tools/atmosphere-fixed-slot-compile.mjs';
test('horizon compile admission includes solver-free fast stage and full canonical repair',()=>{
  const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const source=readFileSync(new URL('../docs/evidence/atmosphere-tiled-full-frame-20261112/budget-canonical-atmosphere.wgsl',import.meta.url),'utf8');
  const stages=prepareFixedSlotSources(source,window.EngineWgslModuleSelector,{horizonRepair:true});
  assert.deepEqual(stages.map(stage=>stage.name),['gather','query','fastResolve','repair']);
  assert.ok(!stages[2].code.includes('fn intersectGravityBody('));
  assert.ok(stages[3].code.includes('fn intersectGravityBody('));
});
