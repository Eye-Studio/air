import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildParentZeroLongitudeSource as build} from '../shaders/webgpu/parent-zero-longitude-source.mjs';
import {buildPointZeroAngleSource} from '../shaders/webgpu/point-zero-angle-source.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const source=e.blob(e.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const selector=window.EngineWgslModuleSelector;
test('OFF transformation changes only parent longitude and composes with existing point policy',()=>{
  const point=buildPointZeroAngleSource(source,selector.functionRange),output=build(point,selector);
  const old=selector.functionRange(point,'globalReliefLatLon');
  const body=selector.functionRange(output,'globalReliefLatLon'),helper=selector.functionRange(output,'globalReliefLongitudeFinite');
  assert.equal(body.text.replace('globalReliefLongitudeFinite(dir.x, dir.z)','atan2(dir.x, dir.z)'),old.text);
  assert.equal(output.replace('// parentZeroLongitudeSource:v1\n'+helper.text+'\n','').replace(body.text,old.text),point);
  for(const name of ['globalReliefField','pointHeightCoordinate','pointHeightAngleFinite'])
    assert.equal(selector.functionRange(output,name).text,selector.functionRange(point,name).text);
});
test('near-zero quotient guard includes signed zero and preserves out-of-domain atan fallback',()=>{
  const helper=selector.functionRange(build(source,selector),'globalReliefLongitudeFinite').text;
  const body=helper.slice(helper.indexOf('{')+1,-1);
  const calls=[];const evaluate=new Function('y','x','abs','atan2',body);
  const fallback=(y,x)=>{calls.push([y,x]);return Math.atan2(y,x);};
  for(const x of [.5,.92,1])for(const y of [0,-0,2**-149,-x*2**-12,x*2**-12]){
    calls.length=0;assert.equal(evaluate(y,x,Math.abs,fallback),y/x);assert.equal(calls.length,0);
  }
  for(const [y,x]of [[0,.49],[1,.92],[0,-1]]){
    calls.length=0;assert.equal(evaluate(y,x,Math.abs,fallback),Math.atan2(y,x));assert.equal(calls.length,1);
  }
});
test('body drift, malformed comments, repeated policy and helper collisions reject',()=>{
  const output=build(source,selector);
  for(const text of [output,source+'\n/*',source.replace('clamp(dir.y, -1.0, 1.0)','dir.y'),
    source+'\nconst globalReliefLongitudeFinite=1.0;'])assert.throws(()=>build(text,selector));
  assert.throws(()=>build(source,{...selector,functionRange:()=>({start:0,end:1,text:'x'})}));
});
