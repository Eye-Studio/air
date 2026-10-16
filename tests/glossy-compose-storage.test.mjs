import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const {builder,source,result}=await loadRayTransport('glossy');
const compose=result.files['glossy-compose.wgsl'];
const fn=(code,name)=>builder.functionRange(code,name).text;

test('stored composition reconstructs each value oracle exactly',()=>{
  const sample=fn(compose,'glossySampleReflectionColorStored')
    .replace('fn glossySampleReflectionColorStored(origin: vec3f, recordIndex: u32, sampleIndex: u32)',
      'fn glossySampleReflectionColor(origin: vec3f, sample: GlossyContinuationSample)')
    .replaceAll('glossyStageRecords[recordIndex].samples[sampleIndex].','sample.');
  assert.equal(sample,fn(result.helpersWGSL,'glossySampleReflectionColor'));
  const blur=fn(compose,'glossyStageBlurColorStored')
    .replace('fn glossyStageBlurColorStored(recordIndex: u32)','fn glossyStageBlurColor(pixel: GlossyContinuationPixel)')
    .replace('glossySampleReflectionColorStored(base.reflOrigin, recordIndex, u32(i))',
      'glossySampleReflectionColor(base.reflOrigin, sample)')
    .replaceAll('glossyStageRecords[recordIndex].samples[u32(i)].','sample.')
    .replaceAll('glossyStageRecords[recordIndex].','pixel.')
    .replace('  for (var i = 0; i < i32(pixel.rayCount); i = i + 1) {\n',
      '  for (var i = 0; i < i32(pixel.rayCount); i = i + 1) {\n    let sample = pixel.samples[i];\n');
  assert.equal(blur,fn(result.helpersWGSL,'glossyStageBlurColor'));
  const mix=fn(compose,'glossyStageMixStored')
    .replace('fn glossyStageMixStored(recordIndex: u32)','fn glossyStageMix(pixel: GlossyContinuationPixel)')
    .replace('glossyStageBlurColorStored(recordIndex)','glossyStageBlurColor(pixel)')
    .replaceAll('glossyStageRecords[recordIndex].','pixel.');
  assert.equal(mix,fn(result.helpersWGSL,'glossyStageMix'));
});

test('stored reads are compose-only and retain tiled helpers',()=>{
  const tiled=builder.createTiledGlossyTransport(result);
  for(const name of ['glossySampleReflectionColorStored','glossyStageBlurColorStored','glossyStageMixStored']){
    assert.equal(fn(tiled.files['glossy-compose.wgsl'],name),fn(compose,name));
    for(const stage of ['prepare','expand','lighting'])assert.ok(!result.files[`glossy-${stage}.wgsl`].includes(`fn ${name}(`));
  }
  assert.match(compose,/var<storage, read> glossyStageRecords/);
  assert.doesNotMatch(compose,/fn glossyStageMix\(|fn glossyStageBlurColor\(/);
});

test('specular and glossy agree at exact eligibility boundaries',()=>{
  assert.match(fn(source,'applyGlossyReflection'),/!\(u\.flags1\.y > 0\.5\)/);
  assert.match(fn(source,'applySpecularReflection'),/u\.flags1\.y > 0\.5 && hit\.roughness >= 0\.02/);
  assert.match(fn(result.files['glossy-prepare.wgsl'],'glossyStagePrepare'),/!\(u\.flags1\.y > 0\.5\)/);
});
