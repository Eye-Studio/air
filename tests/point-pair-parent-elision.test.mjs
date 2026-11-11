import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {elideOpaquePairParent as elide} from '../shaders/webgpu/point-pair-parent-elision.mjs';

const evidence=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
assert.equal(evidence.manifest.sha256,'a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e');
const source=evidence.blob(evidence.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const selector=window.EngineWgslModuleSelector,range=selector.functionRange;
const field=s=>range(s,'globalReliefField').text;

test('authenticated point-pair source changes only the target field, with all caps/roots/bindings untouched',()=>{
  const output=elide(source,range),before=range(source,'globalReliefField'),after=range(output,'globalReliefField');
  assert.equal(output.slice(0,after.start),source.slice(0,before.start));
  assert.equal(output.slice(after.end),source.slice(before.end));
  assert.equal(output.slice(0,after.start)+before.text+output.slice(after.end),source);
  for(const name of ['intersectGlobalReliefDistance','globalReliefTraceSample','globalReliefRadialAltitude',
    'pointHeightSample','globalReliefPointActorMask','globalReliefHeaderOk'])
    assert.equal(range(output,name).text,range(source,name).text);
  assert.equal((output.match(/pointPairParentElision:/g)||[]).length,1);
  assert.ok(output.startsWith('// pointPairReliefSource:v3-v4-parent1\n'));
});

test('one actor sample precedes parent lookup, with exact-one guard and byte-preserved complete fallback',()=>{
  const after=field(elide(source,range)),before=field(source);
  const prefix=`  // pointPairParentElision:exact-weight-one
  let sample = globalReliefPointSample(pos);
  if (sample.y == 1.0) {
    return globalReliefRadialAltitude(pos) - sample.x;
  }
`;
  assert.ok(after.includes(prefix));
  assert.equal(after.replace(prefix,''),before.replace('    let sample = globalReliefPointSample(pos);\n',''));
  assert.equal((after.match(/globalReliefPointSample\(pos\)/g)||[]).length,1);
  assert.ok(after.indexOf('sample.y == 1.0')<after.indexOf('globalReliefSampleHeight('));
  assert.ok(after.includes('height += (camera.x - parentHeight) * camera.y * globalReliefPointActorMask(pos);'));
  assert.ok(after.includes('if (globalRelief[0] == 4.0)'));
});

function execute(text,version,weight,poison=false){
  const calls=[],sample=()=>{calls.push('actor');return{x:7,y:weight};};
  const storage=new Proxy([],{get(_,key){return key==='0'?version:key==='15'?4:8;}});
  const body=text.slice(text.indexOf('{')+1,-1).replace(/\b(\d+)u\b/g,'$1');
  const run=new Function('pos','globalRelief','u32','globalReliefPointSample','globalReliefDirection',
    'globalReliefLatLon','globalReliefSampleHeight','globalReliefPointSampleAt','globalReliefPointActorMask',
    'globalReliefRadialAltitude','mix',body);
  const value=run({},storage,Math.trunc,sample,p=>{calls.push('direction');return p;},()=>({x:1,y:2}),
    ()=>{calls.push('parent');if(poison)throw Error('Parent must not execute');return 19;},
    ()=>{calls.push('camera');if(poison)throw Error('Camera must not execute');return{x:13,y:.75};},
    ()=>{calls.push('mask');return weight===1?0:.6;},()=>101,(a,b,t)=>a*(1-t)+b*t);
  return {value,calls};
}

test('ideal scalar mocks exercise both v3/v4 branches and fallback, not F32/GPU equivalence',()=>{
  const before=field(source),after=field(elide(source,range));
  for(const version of [3,4]){
    assert.deepEqual(execute(after,version,1,true),{value:94,calls:['actor']});
    assert.equal(execute(after,version,1).value,execute(before,version,1).value,
      'Exact-one ideal equivalence assumes the canonical actor-support mask is zero');
    for(const weight of [0,.25,.5,1-2**-24,1+2**-23]){
      const original=execute(before,version,weight),candidate=execute(after,version,weight);
      assert.equal(candidate.value,original.value);
      assert.equal(candidate.calls.filter(c=>c==='actor').length,1);
      assert.equal(candidate.calls[0],'actor');
      assert.equal(candidate.calls.includes('camera'),version===4);
      assert.equal(candidate.calls.includes('mask'),version===4);
    }
  }
});

test('fresh receipt and exact cohort are required; old single-v3 modules are not admitted',()=>{
  assert.throws(()=>elide(elide(source,range),range),/Fresh/);
  for(const changed of [source.replace('v3-v4-parent1','v3-parent1'),source.replace('parent1','parent2'),
    source.replace('// pointPairReliefSource:v3-v4-parent1\n',''),
    source+'\n// pointPairReliefSource:v3-v4-parent1\n',source+'\n// pointParentElision:exact-weight-one',
    source+'\n// singlePointReliefSource:v3-parent1-no-camera'])assert.throws(()=>elide(changed,range),/Fresh/);
  assert.throws(()=>elide(null,range),TypeError);assert.throws(()=>elide(source,null),TypeError);
});

test('field arithmetic, comments and body drift reject against the independent exact pin',()=>{
  for(const [from,to]of [['height = mix(height, sample.x, sample.y);','height = mix(sample.x, height, sample.y);'],
    ['height += (camera.x - parentHeight)','height -= (camera.x - parentHeight)'],
    ['    let parentHeight = height;','    let parentHeight = height; // drift']]){
    const changed=source.replace(from,to);assert.notEqual(changed,source);assert.throws(()=>elide(changed,range),/policy drift/);
  }
  assert.throws(()=>elide(source.replace(field(source),''),range),/Unique/);
});

test('duplicate declarations and forged ranges reject, including comment-separated function tokens',()=>{
  for(const fn of [field(source),'fn\tglobalReliefField(pos: vec3f) -> f32 { return 0.0; }',
    'fn /* nested /* comment */ separator */ globalReliefField(pos: vec3f) -> f32 { return 0.0; }'])
    assert.throws(()=>elide(source+'\n'+fn,range),/Unique/);
  const original=range(source,'globalReliefField');
  for(const fake of [null,{...original,start:original.start+1},{...original,end:original.end-1},
    {...original,start:-1},{...original,end:source.length+1},{...original,start:original.start+.5},
    {...original,text:original.text+' '}])assert.throws(()=>elide(source,()=>fake),/range drift/);
});

test('comment decoys remain untouched and cannot become an edit target',()=>{
  const comment='\n/* nested /* fn globalReliefField() {} */ ignored */\n// fn globalReliefField() {}\n';
  const decorated=source+comment,output=elide(decorated,range);assert.ok(output.endsWith(comment));
  assert.throws(()=>elide(source+'\n/* unclosed',range),/unclosed comment/);
});
