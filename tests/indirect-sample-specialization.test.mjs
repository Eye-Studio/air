import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPointSkyControllerProgram} from '../tools/point-sky-controller-gpu.mjs';
import {buildIndirectSkyContinuation} from '../shaders/webgpu/indirect-sky-continuation.mjs';
import {specializeIndirectSampleBudget} from '../shaders/webgpu/indirect-sample-budget.mjs';
import {createWebGPUBudgetedIndirect} from '../rhi/webgpu-budgeted-indirect.mjs';

const program=await buildPointSkyControllerProgram();
const graph=buildIndirectSkyContinuation({canonical:program.canonical,selector:program.selector,bodyRadius:6371000,
  sceneLayout:{entries:program.contracts.sceneLayout},indirectLayout:{entries:program.contracts.layouts.indirect},
  fieldLayout:{entries:[{binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},
    {binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:80}}]}});

test('four-sample compile requests are identical objects and all body roots remain untouched',()=>{
  for(const stage of graph.stages){
    assert.equal(specializeIndirectSampleBudget(stage,4),stage);
    if(['hitRoot','viewRoot','sunRoot'].includes(stage.id)){
      assert.equal(specializeIndirectSampleBudget(stage,1),stage);
      assert.equal(specializeIndirectSampleBudget(stage,2),stage);
    }
  }
});

test('low budgets compact active lanes and normalize resolve; allocation and layout ABI stays fixed',()=>{
  for(const count of [1,2]){
    const classify=specializeIndirectSampleBudget(graph.stages.find(s=>s.id==='classify'),count);
    const resolve=specializeIndirectSampleBudget(graph.stages.find(s=>s.id==='resolve'),count);
    assert.ok(classify.code.includes(`i < ${count};`));
    assert.match(classify.code,/pathCosineSample\(pixel, tick, budgetStratum\(pixel, tick, u32\(i\)\)\)/);
    assert.ok(classify.code.includes(`index * ${count}u + u32(i)`));
    assert.ok(resolve.code.includes(`i < ${count}u;`));
    assert.ok(resolve.code.includes(`p.diffuse.rgb * indirect * ${count===1?'1.0':'0.5'};`));
    assert.ok(resolve.code.includes(`index * ${count}u + i`));
    assert.equal(classify.bindGroups,graph.stages[0].bindGroups);
    assert.equal(resolve.bindGroups,graph.stages.at(-1).bindGroups);
    for(const stage of graph.stages){
      const code=specializeIndirectSampleBudget(stage,count).code;
      assert.ok(!code.includes('indirectSkyState.pixels[lane / 4u]'));
      assert.ok(!code.includes('indirectSkyTile.size.x * indirectSkyTile.size.y * 4u'));
    }
  }
});

test('invalid budget and changed source shapes fail before compilation',()=>{
  for(const count of [0,3,8,1.5,'1',null])assert.throws(()=>specializeIndirectSampleBudget({},count));
  const classify=graph.stages[0],resolve=graph.stages.at(-1);
  assert.throws(()=>specializeIndirectSampleBudget({...classify,code:classify.code.replace('i < 4;','i < 5;')},1));
  assert.throws(()=>specializeIndirectSampleBudget({...resolve,code:resolve.code.replace('indirect * 0.25','indirect * 0.32')},1));
  assert.throws(()=>createWebGPUBudgetedIndirect({sampleCount:3,compile(){}}));
});
