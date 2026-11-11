import test from 'node:test';
import assert from 'node:assert/strict';
import {createRetainedResourceBudget,retainedDescriptorBytes as bytes} from '../tools/helpers/retained-resource-budget.mjs';

test('logical texture budget includes mips, samples and array layers with independent 3D depth',()=>{
  assert.equal(bytes('texture',{size:[8,4,2],format:'rgba16float',mipLevelCount:3}),672);
  assert.equal(bytes('texture',{size:{width:8,height:4,depthOrArrayLayers:4},dimension:'3d',format:'rgba8unorm',mipLevelCount:3}),584);
  assert.equal(bytes('texture',{size:[8,4],format:'rgba8unorm',sampleCount:4}),512);
  assert.equal(bytes('buffer',{size:448*256*256}),29360128);
});
test('budget rejects before allocation, releases once, and returns detached records',()=>{
  const budget=createRetainedResourceBudget({limitBytes:100});let allocations=0,destroyed=0;
  const factory=()=>{allocations++;return{destroy(){destroyed++;}};};
  const a=budget.create(factory,'buffer',{size:60,label:'first'});
  assert.throws(()=>budget.create(factory,'buffer',{size:41}));assert.equal(allocations,1);
  const snapshot=budget.snapshot();snapshot.live[0].bytes=0;assert.equal(budget.snapshot().live[0].bytes,60);
  a.destroy();a.destroy();assert.equal(destroyed,1);assert.equal(budget.snapshot().liveBytes,0);
  budget.create(factory,'buffer',{size:100});assert.equal(budget.snapshot().peakBytes,100);
});
test('unknown formats, unsafe sizes and invalid mip counts fail closed',()=>{
  for(const descriptor of [{size:[8,8],format:'unknown'},{size:[0,8],format:'rgba8unorm'},
    {size:[8,8],format:'rgba8unorm',mipLevelCount:33}])assert.throws(()=>bytes('texture',descriptor));
  assert.throws(()=>bytes('buffer',{size:Number.MAX_SAFE_INTEGER+1}));
});
