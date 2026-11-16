import test from 'node:test';
import assert from 'node:assert/strict';
import {terrainPipelineRequiredLimits} from '../tools/exact-terrain-cache-pipelines-gpu.mjs';

const limits={maxUniformBuffersPerShaderStage:12,maxStorageBuffersPerShaderStage:8,
  maxSampledTexturesPerShaderStage:16,maxSamplersPerShaderStage:16,maxStorageTexturesPerShaderStage:8};
test('requested compute limits include cache metadata and unsigned texture, not adapter maxima',()=>{
  const groups=[[{visibility:4,buffer:{type:'uniform'}},{visibility:4,buffer:{type:'read-only-storage'}}],
    [{visibility:4,storageTexture:{}},{visibility:1,texture:{}}],[{visibility:4,texture:{}},{visibility:4,buffer:{type:'uniform'}}]];
  assert.deepEqual(terrainPipelineRequiredLimits(groups,limits),{maxUniformBuffersPerShaderStage:2,maxStorageBuffersPerShaderStage:1,
    maxSampledTexturesPerShaderStage:1,maxSamplersPerShaderStage:0,maxStorageTexturesPerShaderStage:1});
  assert.throws(()=>terrainPipelineRequiredLimits([Array.from({length:9},()=>({visibility:4,buffer:{type:'storage'}}))],limits),/eight-storage/);
  assert.throws(()=>terrainPipelineRequiredLimits([[{visibility:4,texture:{}}]],{...limits,maxSampledTexturesPerShaderStage:0}),/Adapter limit/);
});
