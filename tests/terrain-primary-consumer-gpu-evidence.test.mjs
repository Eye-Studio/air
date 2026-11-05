import test from'node:test';
import assert from'node:assert/strict';
import{readFileSync}from'node:fs';
import{gunzipSync}from'node:zlib';
import{createHash}from'node:crypto';
import{createTerrainPrimaryConsumerFixture,createTerrainPrimaryGlobalPacket}from'../tools/terrain-primary-consumer-fixture.mjs';
import{analyzeTerrainPrimaryConsumer}from'../tools/terrain-primary-consumer-analysis.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const load=kind=>gunzipSync(readFileSync(new URL(`../docs/evidence/terrain-primary-consumer-${kind}-20261105-v4.json.gz`,import.meta.url)));
const pins=JSON.parse(readFileSync(new URL('../docs/evidence/terrain-primary-consumer-pins-20261105-v4.json',import.meta.url)));
const manifest=JSON.parse(readFileSync(new URL('../docs/evidence/terrain-primary-consumer-analysis-20261105-v4.json',import.meta.url)));
const fixture=await createTerrainPrimaryConsumerFixture(),global=createTerrainPrimaryGlobalPacket(),original=JSON.parse(load('report'));
test('actual full Trace retains global roots/materials/objects/raw bodyDistance and proves local query replacement',()=>{
  assert.equal(sha(load('input')),pins.input);assert.equal(sha(load('report')),pins.report);assert.equal(sha(global),pins.global);
  assert.equal(load('input').toString(),JSON.stringify(fixture));
  assert.equal(Object.keys(manifest.sourceLfSha256).length,13);
  for(const[path,hash]of Object.entries(manifest.sourceLfSha256))assert.equal(sha(readFileSync(new URL('../'+path,import.meta.url),'utf8').replace(/\r\n/g,'\n')),hash);
  const result=analyzeTerrainPrimaryConsumer(original,fixture,global);
  assert.equal(result.primaryConsumerComparisonPassed,true);assert.equal(result.failures,0);assert.equal(result.active,true);
  assert.deepEqual(result.cases.slice(0,2).map(c=>c.queryCounts.map(q=>q.local)),[[768,128],[768,128]]);
  assert.equal(result.cases[1].objectPixels,400);assert.equal(result.cases[5].globalWinsPixels,446);
  assert.equal(result.cases[5].exact,true);assert.ok(result.cases.every(c=>c.maxDistanceError<1e-4&&c.maxNormalError<2e-4&&c.maxColorError===0));
  assert.equal(result.sourceViewLifetimeAccepted,false);assert.equal(result.canonicalF32TieAccepted,false);
  assert.equal(result.ordinarySceneAccepted,false);assert.equal(result.performanceAccepted,false);
});
test('inert hints, changed global work, poisoned bodyDistance/flags/color and vacuous earlier-root controls cannot pass',()=>{
  const altered=[];
  for(const edit of[
    r=>{r.cases[0].outputs[1]=structuredClone(r.cases[0].outputs[0]);},
    r=>{r.cases[0].queryCounts[1].local=768;},
    r=>{r.cases[5].hintWords.fill(0);},
  ]){const r=structuredClone(original);edit(r);altered.push(r);}
  const rehash=bank=>{bank.sha256=sha(Uint32Array.from(bank.words));};
  for(const[bankIndex,word,value]of[[0,0,0x7fc00000],[3,2,0],[2,1,0x3c003c00],[1,0,0x7bff7bff]]){
    const r=structuredClone(original),bank=r.cases[0].outputs[1][bankIndex];bank.words[word]=value;rehash(bank);altered.push(r);
  }
  for(const r of altered)assert.equal(analyzeTerrainPrimaryConsumer(r,fixture,global).primaryConsumerComparisonPassed,false);
  const missing=structuredClone(original);missing.cases.pop();assert.throws(()=>analyzeTerrainPrimaryConsumer(missing,fixture,global),/input-bound/);
  const changedGlobal=structuredClone(original);changedGlobal.cases[0].queryCounts[1].global=767;
  assert.throws(()=>analyzeTerrainPrimaryConsumer(changedGlobal,fixture,global),/query counts/);
  const wrongInput=structuredClone(original);wrongInput.globalSha256='0'.repeat(64);
  assert.throws(()=>analyzeTerrainPrimaryConsumer(wrongInput,fixture,global),/input-bound/);
});
