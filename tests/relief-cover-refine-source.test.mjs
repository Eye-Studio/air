import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {reliefSplitSources,reliefSplitEntries} from '../tools/relief-split-source.mjs';
const parent=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const archived=loadRocketEvidence(new URL('../docs/evidence/relief-split-20261112/',import.meta.url),[]);
const canonical=parent.blob(parent.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
const selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
const window={};vm.runInNewContext(selector,{window});const api=window.EngineWgslModuleSelector;

test('default split bytes remain exactly archived and contain no refine binding',()=>{
  for(const options of [{},{envelopeCover:false,refineCover:false}]){
    const stages=reliefSplitSources(canonical,selector,options);
    for(const [name,code]of Object.entries(stages)){
      assert.equal(code,archived.blob(archived.archive.cases.split.files['probe/'+name+'.wgsl']).toString());
      assert.doesNotMatch(code,/splitCoverWork|airReliefCoverCanSkip/);
    }
  }
});

test('all four exact entries skip only after count guard and before any work write',()=>{
  const stages=reliefSplitSources(canonical,selector,{refineCover:true});
  for(const [name,entry]of Object.entries(reliefSplitEntries)){
    const code=stages[name],main=api.functionRange(code,entry).text;
    assert.ok(code.indexOf('struct AirReliefQueryWork')<code.indexOf('var<storage,read> splitCoverWork'));
    assert.match(code,/@group\(1\) @binding\(4\) var<storage,read> splitCoverWork/);
    assert.ok(main.indexOf('arrayLength(&splitWork)')<main.indexOf('if(airReliefCoverCanSkip(i))'));
    assert.ok(main.indexOf('if(airReliefCoverCanSkip(i))')<main.indexOf('splitWork[i]'));
    const old=api.functionRange(reliefSplitSources(canonical,selector)[name],entry).text;
    assert.equal(main.replace('if(airReliefCoverCanSkip(i)){return;}',''),old);
    const skip=api.functionRange(code,'airReliefCoverCanSkip').text;
    assert.ok(skip.includes('if(i>=arrayLength(&splitCoverWork)){return false;}'));
    assert.doesNotMatch(skip,/splitWork\[|splitCoverWork\[i\]\s*=/);
  }
});

test('cover backend stages have no reachable DFS; refine stays exact backend',()=>{
  for(const code of Object.values(reliefSplitSources(canonical,selector,{envelopeCover:true})))
    assert.throws(()=>api.functionRange(code,'heightEnvelopeRect'),/Expected one/);
  const exact=reliefSplitSources(canonical,selector,{refineCover:true});
  assert.ok(api.functionRange(exact.point,'heightEnvelopeRect'));
  assert.ok(api.functionRange(exact.parent,'heightEnvelopeRect'));
});

test('strict flags reject malformed values and every refine experiment conflict',()=>{
  for(const key of ['envelopeCover','refineCover'])for(const value of [0,1,null,'false',{}])
    assert.throws(()=>reliefSplitSources(canonical,selector,{[key]:value}),/boolean/);
  for(const key of ['envelopeCover','cellTightening','diagnostics','asinUnion','atanReserve','asinPartition','explicitLatitude','queueGuard','typedQueue','workIdentity'])
    assert.throws(()=>reliefSplitSources(canonical,selector,{refineCover:true,[key]:true}),/all other experiments false/);
});

test('skip predicate CPU controls: pending/unknown/NaN/zero touching always refine',()=>{
  const skip=(row,available=true)=>available&&row.state===4&&[1,2].includes(row.policy)
    &&row.field.every(Number.isFinite)&&row.field[0]<=row.field[1]&&(row.field[0]>0||row.field[1]<0);
  for(const policy of [1,2]){
    assert.equal(skip({state:4,policy,field:[1,2]}),true);assert.equal(skip({state:4,policy,field:[-2,-1]}),true);
  }
  for(const row of [{state:3,policy:2,field:[1,2]},{state:4,policy:0,field:[1,2]},
    ...[[1,-1],[NaN,2],[1,Infinity],[-Infinity,-1],[0,2],[-2,0],[-1,1],[0,0]].map(field=>({state:4,policy:2,field}))])
    assert.equal(skip(row),false);
  assert.equal(skip({state:4,policy:2,field:[1,2]},false),false);
});
