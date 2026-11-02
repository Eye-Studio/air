import test from 'node:test';
import assert from 'node:assert/strict';
import {createPointHeightTextureSource} from '../shaders/webgpu/terrain-word-texture.mjs';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('point-grid variant moves only four payload taps, not descriptors or interpolation',()=>{
  const context={window:{}};vm.createContext(context);
  for(const file of ['global-relief.js','wgsl-module-selector.js'])vm.runInContext(
    readFileSync(new URL('../shaders/webgpu/'+file,import.meta.url),'utf8'),context);
  const source='// singlePointReliefSource:v3-parent1-no-camera\n// pointSampleFusion:v3-single-invocation\n'
    +context.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
  const {functionRange}=context.window.EngineWgslModuleSelector;
  const result=createPointHeightTextureSource(source,functionRange);
  assert.equal(result.replacedLoads,4);
  const before=functionRange(source,'pointHeightSample'),after=functionRange(result.source,'pointHeightSample');
  const calls=[...after.text.matchAll(/textureLoad\(terrainPointHeight,/g)];assert.equal(calls.length,4);
  assert.match(after.text,/arrayLength\(&globalRelief\)/);assert.match(after.text,/offset > available \|\| count > available - offset/);
  assert.match(after.text,/mix\(rowA, rowB, f.y\)/);
  assert.equal(result.source.slice(result.source.indexOf('// singlePointReliefSource'),after.start),source.slice(0,before.start));
  assert.equal(result.source.slice(after.end,-'\n@group(0) @binding(19) var terrainPointHeight: texture_2d<f32>;\n'.length),source.slice(before.end));
  for(const invalid of [source.replace('// pointSampleFusion:v3-single-invocation\n',''),
    source.replace('globalRelief[offset + a.y * size.x + a.x]','0.0'),result.source,
    source+'\n@binding(19) @group(0) var already:texture_2d<f32>;'])
    assert.throws(()=>createPointHeightTextureSource(invalid,functionRange));
});
