import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildPointZeroAngleSource as build} from '../shaders/webgpu/point-zero-angle-source.mjs';

const evidence = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const source = evidence.blob(evidence.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
const window = {};
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const range = window.EngineWgslModuleSelector.functionRange;
const output = build(source,range);
const original = range(source,'pointHeightCoordinate'),coordinate = range(output,'pointHeightCoordinate');
const helper = range(output,'pointHeightAngleFinite');

test('actual pinned source changes only two coordinate calls and inserts the exact helper',()=>{
  assert.ok(output.startsWith('// pointPairReliefSource:v3-v4-parent1\n'));
  assert.equal(coordinate.text.replaceAll('pointHeightAngleFinite(','atan2('),original.text);
  assert.equal((coordinate.text.match(/pointHeightAngleFinite\(/g)||[]).length,2);
  assert.equal((coordinate.text.match(/atan2\(/g)||[]).length,0);
  const insertion='// pointZeroAngleSource:v1\n'+helper.text+'\n';
  assert.equal(output.slice(0,helper.start-insertion.indexOf('fn ')),source.slice(0,original.start));
  assert.equal(output.replace(insertion,'').replace(coordinate.text,original.text),source);
  for(const name of ['pointHeightSample','globalReliefField','intersectGlobalReliefDistance','globalReliefPointActorMask'])
    assert.equal(range(output,name).text,range(source,name).text);
  assert.equal(helper.text,`fn pointHeightAngleFinite(y: f32, x: f32) -> f32 {
  if (x >= 1.0 && abs(y) <= x * 0.000244140625) { return y / x; }
  return atan2(y, x);
}`);
});

function evaluate(y,x) {
  const calls=[];
  const body=helper.text.slice(helper.text.indexOf('{')+1,-1);
  const value=new Function('y','x','abs','atan2',body)(y,x,Math.abs,(y,x)=>{calls.push([y,x]);return Math.atan2(y,x);});
  return {value,calls};
}

test('inclusive 2^-12 threshold, x>=1 gate, signed zero and atan fallback are explicit',()=>{
  const F=Math.fround,k=2**-12;
  for(const x of [1,2,1024,1e8]) for(const sign of [-1,1]) {
    const edge=F(x*k);
    for(const y of [sign*edge,sign*F(edge*(1-2**-23)),sign*2**-149]) {
      const r=evaluate(y,x);assert.deepEqual(r.calls,[]);assert.equal(r.value,y/x);
    }
    const y=sign*F(edge*(1+2**-23));assert.deepEqual(evaluate(y,x).calls,[[y,x]]);
  }
  for(const [y,x] of [[0,0],[0,-1],[1,1],[k,1-2**-24],[1,-10],[-1,0]]) {
    const r=evaluate(y,x);assert.deepEqual(r.calls,[[y,x]]);assert.equal(r.value,Math.atan2(y,x));
  }
  assert.ok(Object.is(evaluate(-0,1).value,-0));assert.ok(Object.is(evaluate(0,1).value,0));
});

test('real small-angle approximation error follows cubic bound, not a GPU/bit-exact assertion',()=>{
  for(let i=-1000;i<=1000;i++) {
    const z=(i/1000)*2**-12,error=Math.abs(z-Math.atan(z));
    assert.ok(error<=Math.abs(z)**3/3+8*Number.EPSILON*Math.abs(z));
  }
  assert.notEqual(evaluate(2**-12,1).value,Math.atan2(2**-12,1));
});

test('receipt, exact body, unique declarations, collisions and selector ranges fail closed',()=>{
  for(const s of [source.replace('// pointPairReliefSource:v3-v4-parent1\n',''),
    source.replace('v3-v4-parent1','v3-v4-parent2'),source+'\n// pointPairReliefSource:v3-v4-parent1',
    source.replace(original.text,''),source+'\n'+original.text,
    source.replace('let correction = x * x','let correction = x + x'),
    source.replace('atan2(x, h)','atan2(x, h + 1.0)'),
    source+'\nconst pointHeightAngleFinite = 1.0;',output,source+'\n/*'])
    assert.throws(()=>build(s,range));
  assert.throws(()=>build(source,(s,n)=>({...range(s,n),start:range(s,n).start+1})));
  assert.throws(()=>build(source,()=>null));
  assert.throws(()=>build(null,range),TypeError);assert.throws(()=>build(source),TypeError);
});

test('comment declarations/collisions are not code and unrelated atan2 calls remain untouched',()=>{
  const comments='\n/* fn pointHeightCoordinate( /* nested */ pointHeightAngleFinite */\n// fn pointHeightCoordinate(\n';
  const decorated=source.slice(0,original.start)+comments+source.slice(original.start)
    +'\nfn unrelatedAngle(y:f32,x:f32)->f32 { return atan2(y,x); }\n';
  const transformed=build(decorated,range);
  assert.ok(transformed.includes(comments));
  assert.equal(range(transformed,'unrelatedAngle').text,range(decorated,'unrelatedAngle').text);
});
