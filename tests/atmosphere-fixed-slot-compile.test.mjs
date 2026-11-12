import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {prepareFixedSlotSources} from '../tools/atmosphere-fixed-slot-compile.mjs';
const source=readFileSync(new URL('../docs/evidence/atmosphere-tiled-full-frame-20261112/budget-canonical-atmosphere.wgsl',import.meta.url),'utf8');
const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});

test('pinned current factory prepares all three actual stages',()=>{
  const stages=prepareFixedSlotSources(source,window.EngineWgslModuleSelector);
  assert.deepEqual(stages.map(s=>s.name),['gather','query','resolve']);
  for(const stage of stages)assert.ok(window.EngineWgslModuleSelector.functionRange(stage.code,stage.entryPoint));
  assert.match(stages[0].code,/visible = true;/);
  assert.match(stages[1].code,/@workgroup_size\(64\)/);
  assert.match(stages[2].code,/atomicAdd\(&qaRequestGatherControl.fallback,65536u\)/);
  assert.throws(()=>prepareFixedSlotSources(source+'\n',window.EngineWgslModuleSelector),/Pinned atmosphere/);
});

test('owned runner remains compile-only with strict bounded deadline',()=>{
  const code=readFileSync(new URL('../tools/atmosphere-fixed-slot-compile.mjs',import.meta.url),'utf8');
  assert.match(code,/deadlineMs:120000/);assert.match(code,/layout:'auto'/);
  for(const forbidden of ['dispatchWorkgroups(', 'queue.submit(', 'device.createBuffer(', 'device.createTexture('])
    assert.ok(!code.includes(forbidden),forbidden);
});
