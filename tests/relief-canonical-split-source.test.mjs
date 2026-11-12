import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {reliefSplitSources,reliefSplitEntries} from '../tools/relief-split-source.mjs';
const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const archive=loadRocketEvidence(new URL('../docs/evidence/relief-split-20261112/',import.meta.url),[]);
const canonical=p.blob(p.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
const selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
const window={};vm.runInNewContext(selector,{window});const range=window.EngineWgslModuleSelector.functionRange;

test('default and explicit false preserve archived split shader bytes',()=>{
  for(const options of [{},{canonicalGraph:false}])for(const [key,source]of Object.entries(reliefSplitSources(canonical,selector,options)))
    assert.equal(source,archive.blob(archive.archive.cases.split.files['probe/'+key+'.wgsl']).toString());
});

test('canonical split has full-only policy, canonical atan bounds and no reachable scalar graph',()=>{
  for(const envelopeCover of [false,true]){
    const stages=reliefSplitSources(canonical,selector,{canonicalGraph:true,envelopeCover});
    assert.deepEqual(Object.keys(stages),Object.keys(reliefSplitEntries));
    for(const source of Object.values(stages)){
      assert.doesNotMatch(source,/fn (?:airIvFinitePointAngle|pointHeightAngleFinite|globalReliefField)\(/);
      assert.doesNotMatch(source,/vec4u\(1u,0u,0u,0u\)/);
    }
    const actor=range(stages.point,'airReliefPointStage').text;
    assert.match(actor,/splitWork\[i\]\.state.x=3u;/);
    assert.doesNotMatch(actor,/select\(3u,2u/);
    const coordinate=range(stages.point,'airPointCoordinateBounds').text;
    assert.equal(coordinate.split('airIvPointAtan(').length,3);
    const compose=range(stages.compose,'airReliefComposeStage').text;
    assert.match(compose,/if\(status==3u&&flags==15u\)/);
    assert.doesNotMatch(compose,/status==2u|v.altitude,v.actorHeight/);
    assert.match(compose,/airHeightPolynomialBounds\(v.parent,v.actorHeight,v.cameraHeight,v.actorWeight,v.cameraWeight,v.mask\)/);
    assert.ok(range(stages.parent,'airParentGridHeightBounds'));
    assert.match(actor,/splitWork\[i\]\.bound.cameraHeight=sample.height/);
    if(envelopeCover)assert.throws(()=>range(stages.parent,'heightEnvelopeRect'),/Expected one/);
  }
});

test('only three pinned stage/coordinate edits occur; other stage math remains unchanged',()=>{
  const baseline=reliefSplitSources(canonical,selector),candidate=reliefSplitSources(canonical,selector,{canonicalGraph:true});
  assert.equal(candidate.radial,baseline.radial);
  assert.equal(range(candidate.parent,'airReliefParentStage').text,range(baseline.parent,'airReliefParentStage').text);
  assert.equal(range(candidate.point,'airPointCoordinateBounds').text,
    range(baseline.point,'airPointCoordinateBounds').text.replaceAll('airIvFinitePointAngle(','airIvPointAtan('));
  assert.equal(range(candidate.compose,'airHeightPolynomialBounds').text,range(baseline.compose,'airHeightPolynomialBounds').text);
});

test('malformed canonical flag, incompatible experiments and canonical source drift reject',()=>{
  for(const canonicalGraph of [0,1,null,'true',{}])assert.throws(()=>reliefSplitSources(canonical,selector,{canonicalGraph}),/boolean/);
  for(const name of ['cellTightening','diagnostics','asinUnion','atanReserve','asinPartition','explicitLatitude','queueGuard','typedQueue','workIdentity','refineCover'])
    for(const value of [true,null,0])assert.throws(()=>reliefSplitSources(canonical,selector,{canonicalGraph:true,[name]:value}));
  assert.throws(()=>reliefSplitSources(canonical,selector,{canonicalGraph:true,envelopeCover:1}),/boolean/);
  assert.throws(()=>reliefSplitSources(canonical.replace('fn globalReliefField(', 'fn changedField('),selector,{canonicalGraph:true}));
});

test('portable split retains matching finite-angle bounds and full parent/camera composition only',()=>{
  for(const envelopeCover of [false,true]){
    const stages=reliefSplitSources(canonical,selector,{canonicalGraph:true,portableAngles:true,envelopeCover});
    for(const source of Object.values(stages)){
      assert.doesNotMatch(source,/fn (?:pointHeightAngleFinite|pointHeightCoordinate|globalReliefField)\(/);
      assert.doesNotMatch(source,/vec4u\(1u,0u,0u,0u\)/);
    }
    assert.ok(range(stages.point,'airIvFinitePointAngle'));
    assert.equal(range(stages.point,'airPointCoordinateBounds').text.split('airIvFinitePointAngle(').length,3);
    assert.match(range(stages.point,'airReliefPointStage').text,/splitWork\[i\]\.state.x=3u;/);
    assert.match(range(stages.point,'airReliefPointStage').text,/splitWork\[i\]\.bound.cameraHeight=sample.height/);
    assert.ok(range(stages.parent,'airParentGridHeightBounds'));
    const compose=range(stages.compose,'airReliefComposeStage').text;
    assert.match(compose,/if\(status==3u&&flags==15u\)/);
    assert.match(compose,/airHeightPolynomialBounds\(v.parent,v.actorHeight,v.cameraHeight,v.actorWeight,v.cameraWeight,v.mask\)/);
    assert.doesNotMatch(compose,/status==2u/);
  }
});

test('portable option is strict, requires canonical mode and preserves explicit false bytes',()=>{
  for(const portableAngles of [null,0,1,'true',{}])assert.throws(()=>reliefSplitSources(canonical,selector,{canonicalGraph:true,portableAngles}),/boolean/);
  assert.throws(()=>reliefSplitSources(canonical,selector,{portableAngles:true}),/requires canonicalGraph/);
  for(const canonicalGraph of [false,true])assert.deepEqual(reliefSplitSources(canonical,selector,{canonicalGraph}),
    reliefSplitSources(canonical,selector,{canonicalGraph,portableAngles:false}));
  for(const name of ['cellTightening','diagnostics','asinUnion','atanReserve','asinPartition','explicitLatitude','queueGuard','typedQueue','workIdentity','refineCover'])
    assert.throws(()=>reliefSplitSources(canonical,selector,{canonicalGraph:true,portableAngles:true,[name]:true}),/all other experiments/);
});
