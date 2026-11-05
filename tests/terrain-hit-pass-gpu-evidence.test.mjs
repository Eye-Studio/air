import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {createTerrainHitPassFixture} from '../tools/terrain-hit-pass-fixture.mjs';
import {analyzeTerrainHitPassReport} from '../tools/terrain-hit-pass-analysis.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const load=kind=>gunzipSync(readFileSync(new URL(`../docs/evidence/terrain-hit-pass-${kind}-20261105.json.gz`,import.meta.url)));
const pins=JSON.parse(readFileSync(new URL('../docs/evidence/terrain-hit-pass-pins-20261105.json',import.meta.url)));
const fixture=await createTerrainHitPassFixture(),original=JSON.parse(load('report'));
const manifest=JSON.parse(readFileSync(new URL('../docs/evidence/terrain-hit-pass-analysis-20261105.json',import.meta.url)));

test('actual browser terrain pass matches independent f64 source triangles and drains pooled resources',()=>{
  assert.equal(sha(load('input')),pins.input);assert.equal(sha(load('report')),pins.report);
  assert.equal(load('input').toString(),JSON.stringify(fixture));
  assert.equal(Object.keys(manifest.sourceLfSha256).length,12);
  for(const [path,hash] of Object.entries(manifest.sourceLfSha256)){
    const source=readFileSync(new URL('../'+path,import.meta.url),'utf8').replace(/\r\n/g,'\n');
    assert.equal(sha(source),hash);
  }
  const result=analyzeTerrainHitPassReport(original,fixture);
  assert.equal(result.terrainHitPassAccepted,true);assert.equal(result.hits,1600);assert.equal(result.empty,704);
  assert.equal(result.failures,0);assert.equal(result.pooled,true);assert.equal(result.drained,true);
  assert.ok(result.maxDistanceError<1e-4);assert.ok(result.maxNormalError<2e-4);
  assert.equal(result.ordinarySceneAccepted,false);assert.equal(result.performanceAccepted,false);
});

test('missing inputs and poisoned common-mode hit/miss/normal words cannot false-pass',()=>{
  const missing=structuredClone(original);missing.reports.pop();
  assert.throws(()=>analyzeTerrainHitPassReport(missing,fixture),/input-bound/);
  const mismatch=structuredClone(original);mismatch.inputSha256='0'.repeat(64);
  assert.throws(()=>analyzeTerrainHitPassReport(mismatch,fixture),/input-bound/);
  const rehash=run=>{run.sha256=sha(Uint32Array.from(run.words));};
  for(const edit of [
    run=>{const i=run.words.findIndex((v,k)=>k%4===3&&v!==0);run.words[i]=0;},
    run=>{const i=run.words.findIndex((v,k)=>k%4===3&&v!==0);run.words[i-2]=0x7fc00000;},
    run=>{const i=fixture.views[0].expected.findIndex(v=>v===null)*4;run.words[i+3]=0x3f800000;},
  ]){
    const poisoned=structuredClone(original);edit(poisoned.reports[0]);rehash(poisoned.reports[0]);
    poisoned.reports[2]=structuredClone(poisoned.reports[0]);
    const result=analyzeTerrainHitPassReport(poisoned,fixture);
    assert.equal(result.restoredExact,true);assert.ok(result.failures>0);assert.equal(result.terrainHitPassAccepted,false);
  }
  for(const edit of [r=>{r.stats.targetAllocations=3;},r=>{r.finalStats.pass.bytes=1;},r=>{r.wrongFrameRejected=false;}]){
    const poisoned=structuredClone(original);edit(poisoned);
    assert.equal(analyzeTerrainHitPassReport(poisoned,fixture).terrainHitPassAccepted,false);
  }
});
