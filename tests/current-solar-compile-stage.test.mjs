import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildCurrentSolarCompileStage} from '../tools/current-solar-compile-stage.mjs';
import {validateLayouts,requiredLimits} from '../tools/dawn-capture-compile.mjs';
const result=await buildCurrentSolarCompileStage();

test('reconstructs pinned current runtime Specular Solar, not historical AIRSPC source',()=>{
  assert.equal(result.sourceSHA256,'f3b7f6fa62363dc3c92e6a19c24240e2654ca1fa355d30ecbe99f7ef9039b2d3');
  assert.equal(createHash('sha256').update(result.stage.code).digest('hex'),result.sourceSHA256);
  assert.equal(result.stage.entryPoint,'specularMain');assert.equal(result.provenance.recordStride,384);
  assert.equal(result.provenance.parameters.reliefSourceCapability,'point-pair-v3-v4');
  assert.match(result.stage.code,/fn specularSolarLight\(/);assert.match(result.stage.code,/-> AtmosphereTransport/);
  assert.equal(result.provenance.defaultActivated,false);
});

test('actual scene/specular/transport groups satisfy compileStage descriptor validation',()=>{
  const groups=result.stage.bindGroups;assert.equal(groups.length,3);validateLayouts(groups);
  assert.equal(groups[0].entries.length,19);
  assert.deepEqual(groups[1].entries.map(e=>e.binding),[0,1,2,3,4,8,9]);
  assert.equal(groups[1].entries.find(e=>e.binding===9).storageTexture.access,'write-only');
  assert.deepEqual(groups[2].entries,[{binding:0,visibility:4,buffer:{type:'storage'}},
    {binding:1,visibility:4,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:16}}]);
  const limits=requiredLimits(result.stage,{maxStorageTexturesPerShaderStage:8,maxStorageBuffersPerShaderStage:8,
    maxSampledTexturesPerShaderStage:16,maxUniformBuffersPerShaderStage:12,maxSamplersPerShaderStage:16});
  assert.equal(limits.maxStorageTexturesPerShaderStage,7);
  assert.equal(limits.maxStorageBuffersPerShaderStage,8);
});

test('returned descriptors are detached and malformed variants fail validation',async()=>{
  const changed=structuredClone(result.stage.bindGroups);changed[2].entries[1].buffer.hasDynamicOffset='yes';
  assert.throws(()=>validateLayouts(changed));
  result.stage.bindGroups[0].entries[0].binding=999;
  const fresh=await buildCurrentSolarCompileStage();assert.equal(fresh.stage.bindGroups[0].entries[0].binding,0);
});
