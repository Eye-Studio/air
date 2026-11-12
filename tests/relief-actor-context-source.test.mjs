import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {buildReliefActorContextSource as build} from '../tools/helpers/relief-actor-context-source.mjs';
const source=readFileSync(new URL('../docs/evidence/atmosphere-tiled-full-frame-20261112/budget-canonical-atmosphere.wgsl',import.meta.url),'utf8');
const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const selector=window.EngineWgslModuleSelector;

test('actual fixture changes only field and adds coordinate-taking mask',()=>{
  const result=build(source),before=selector.functionRange(source,'globalReliefField');
  const after=selector.functionRange(result,'globalReliefField'),helper=selector.functionRange(result,'qaReliefActorMaskAt');
  assert.equal(result.slice(0,after.start),source.slice(0,before.start));
  assert.equal(result.slice(after.end,helper.start),source.slice(before.end)+'\n');
  assert.equal(result.slice(helper.end),'\n');
  for(const name of ['pointHeightSample','pointHeightCoordinate','globalReliefPointActorMask','globalReliefTraceSample','intersectGlobalReliefDistance'])
    assert.equal(selector.functionRange(result,name).text,selector.functionRange(source,name).text,name);
});

test('sample and mask share one coordinate with exact mask tail and field operation order',()=>{
  const result=build(source),field=selector.functionRange(result,'globalReliefField').text;
  assert.equal((field.match(/pointHeightCoordinate\(/g)||[]).length,1);
  assert.equal((field.match(/globalReliefPointFrame\(/g)||[]).length,1);
  assert.match(field,/pointHeightSample\(u32\(globalRelief\[u32\(globalRelief\[15\]\) \+ 2u\]\), qaReliefActorFrame, qaReliefActorCoordinate\)/);
  const mask=selector.functionRange(source,'globalReliefPointActorMask').text;
  assert.ok(selector.functionRange(result,'qaReliefActorMaskAt').text.endsWith(mask.slice(mask.indexOf('  let last ='))));
  const order=['globalReliefSampleHeight','let parentHeight = height','let qaReliefActorFrame',
    'let sample = pointHeightSample','height = mix(height, sample.x, sample.y)',
    'if (globalRelief[0] == 4.0)','let camera = globalReliefPointSampleAt',
    'height += (camera.x - parentHeight) * camera.y * qaReliefActorMaskAt',
    'return globalReliefRadialAltitude(pos) - height'];
  let position=-1;for(const text of order){const at=field.indexOf(text);assert.ok(at>position,text);position=at;}
});

test('drift, missing functions, duplicates and live namespace collisions fail closed',()=>{
  for(const name of ['globalReliefField','globalReliefPointActorMask','globalReliefPointSample','globalReliefPointSampleAt',
    'globalReliefPointFrame','globalReliefPointFrameAt','pointHeightCoordinate','pointHeightSample']){
    const range=selector.functionRange(source,name);
    assert.throws(()=>build(source.slice(0,range.start)+source.slice(range.end)),/Unique/);
    assert.throws(()=>build(source+'\n'+range.text),/Unique/);
    assert.throws(()=>build(source.slice(0,range.start)+range.text.replace('{','{\n  // drift')+source.slice(range.end)),/drift/);
  }
  assert.throws(()=>build(source+'\nfn qaReliefActorMaskAt() {}'),/collision/);
  assert.throws(()=>build(build(source)),/collision/);
});

test('comment decoys are not declarations; unrelated source is preserved',()=>{
  const decorated='// fn globalReliefField(pos: vec3f) {} qaReliefActorMaskAt\n'+source+'\n// unrelated tail\n';
  const result=build(decorated);assert.ok(result.startsWith('// fn globalReliefField'));
  assert.ok(result.includes('// unrelated tail'));
  const fake={...selector,functionRange(s,n){const range=selector.functionRange(s,n);return {...range,start:range.start+1};}};
  assert.throws(()=>build(source,{selector:fake}),/drift/);
});
