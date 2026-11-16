import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {hoistReliefWindowSeparation} from '../shaders/webgpu/relief-window-separation-hoist.mjs';
const h=await loadRayTransport('direct');
const range=h.builder.functionRange;
const source=h.manifest.buildDirectTransportWGSL(h.ray,{maxSpheres:32,worldGeometry:true,
  globalRelief:true,lineLighting:false,primaryWater:false}).files['direct-lighting.wgsl'];
const result=hoistReliefWindowSeparation(source,range);
test('only root caller changes; canonical sample and all other functions stay exact',()=>{
  for(const m of source.matchAll(/fn\s+(\w+)\s*\(/g))if(m[1]!=='intersectGlobalReliefDistance')
    assert.equal(range(result,m[1]).text,range(source,m[1]).text);
  const caller=range(result,'intersectGlobalReliefDistance').text;
  assert.equal((caller.match(/airWindowSeparation\(\)/g)||[]).length,1);
  assert.ok(caller.indexOf('airWindowSeparation()')>caller.indexOf('globalReliefEnabled()'));
  assert.ok(caller.indexOf('airWindowSeparation()')<caller.indexOf('for (var i'));
  assert.equal((caller.match(/airWindowSeparationSample\(/g)||[]).length,2);
  assert.doesNotMatch(caller,/var<private>|globalReliefTraceSample\(/);
});
test('hoisted helper guards v4 reads and retains exact separation expression',()=>{
  const helper=range(result,'airWindowSeparation').text;
  assert.ok(helper.indexOf('!= 4.0')<helper.indexOf('globalRelief[d + 37u]'));
  assert.match(helper,/return length\(globalReliefPointVector/);
  const old=range(source,'globalReliefTraceSample').text;
  const changed=range(result,'airWindowSeparationSample').text;
  const start=old.indexOf('      let actorFrame =');
  const end=old.indexOf(';',old.indexOf('      let separate ='))+1;
  assert.equal(changed,old.replace('fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32)',
    'fn airWindowSeparationSample(pos: vec3f, rd: vec3f, tangentSpeed: f32, windowsSeparate: bool)')
    .replace(old.slice(start,end),'      let separate = windowsSeparate;'));
});
test('rejects repeated transforms, source drift and unsupported source',()=>{
  assert.throws(()=>hoistReliefWindowSeparation(result,range));
  assert.throws(()=>hoistReliefWindowSeparation(source.replace('var t = tEnter;','var t = tEnter + 1.0;'),range));
  const sample=range(source,'globalReliefTraceSample').text;
  assert.throws(()=>hoistReliefWindowSeparation(source.replace(sample,sample.replace('let moat =','let moatX =')),range));
  assert.throws(()=>hoistReliefWindowSeparation(source));
});
