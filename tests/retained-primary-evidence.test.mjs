// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { analyzeRetainedPrimary } from '../tools/retained-primary-analysis.mjs';
import { buildRetainedPrimaryStage } from '../tools/retained-primary-stage.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';

const e=verifiedEvidence(new URL('../docs/evidence/retained-primary-profile-20261107/',import.meta.url),8*1024*1024);
const report=e.json('report.json');
const sha=b=>createHash('sha256').update(b).digest('hex');

test('entry-v0 historical: actual Vulkan Primary repeats retain finite raw planes and honest historical differences',()=>{
  const differences=[];
  for(let plane=0;plane<4;plane++){
    const actual=e.get(`primary-hit${plane}.bin`),old=e.get(`historical-hit${plane}.bin`),word=plane===0?4:2;
    assert.equal(actual.length,788*559*4*word);assert.equal(old.length,actual.length);
    let mismatch=0,nonfinite=0;
    for(let i=0;i<actual.length;i+=word){
      const a=word===4?actual.readUInt32LE(i):actual.readUInt16LE(i);
      const b=word===4?old.readUInt32LE(i):old.readUInt16LE(i);
      if(a!==b)mismatch++;
      const exponent=word===4?0x7f800000:0x7c00;
      if((a&exponent)===exponent)nonfinite++;
    }
    assert.equal(nonfinite,0);differences.push(mismatch);
    for(const row of report.observations.slice(1)){
      assert.equal(row.planes[plane].sha256,sha(actual));
      assert.equal(row.planes[plane].historicalMismatchedWords,mismatch);
    }
    const poison=Buffer.alloc(actual.length);
    for(let i=0;i<poison.length;i+=word)if(word===4)poison.writeUInt32LE(0x7fc00123,i);else poison.writeUInt16LE(0x7e09,i);
    assert.equal(report.observations[0].planes[plane].sha256,sha(poison));
  }
  assert.deepEqual(differences,[426878,16556,6,0]);
});
test('entry-v0 historical: all native timing samples are retained but upward drift does not establish steady cost',()=>{
  const analysis=analyzeRetainedPrimary(report);
  assert.deepEqual(analysis,e.json('analysis.json'));
  assert.deepEqual(analysis.times,[1.99376,2.27344,2.624896,2.835392,3.104128,3.60976,3.900864,4.260704]);
  assert.equal(analysis.monotonicIncreasing,true);assert.ok(analysis.splitMedianDriftRatio>.37);
  assert.equal(analysis.steadyTimingEstablished,false);assert.equal(analysis.performanceAccepted,false);
  assert.equal(analysis.fps,null);
  const guard=e.json('guard.json');
  assert.equal(guard.childId,9364);assert.equal(guard.exitCode,0);assert.equal(guard.failure,null);
  assert.deepEqual(guard.cleanupErrors,[]);assert.equal(guard.clockPolicy,'unaltered');
  assert.equal(guard.jobBytes,6*1024**3);assert.equal(guard.wallSeconds,120);assert.equal(guard.outputBytes,256*1024**2);
  assert.equal(guard.binarySha256,'f644b5602c55814b6344e5023bf3ead2d2fb5534b49e0e3c2f44e53a21f3e87e');
});
test('entry-v0 historical: zero intervals, wrong provenance, coverage holes and nonidentical repeats cannot certify timing',()=>{
  for(const change of [r=>r.captureSha256='0'.repeat(64),r=>r.sourceSha256='0'.repeat(64),r=>r.ordinaryFrame=true,
    r=>r.observations.pop(),r=>r.observations[1].planes[0].nonfiniteWords=1,
    r=>r.observations[2].planes[0].sha256='0'.repeat(64),r=>r.observations[3].gpuMs=0]){
    const r=structuredClone(report);change(r);assert.throws(()=>analyzeRetainedPrimary(r));
  }
  const missing=structuredClone(report);missing.observations[3].gpuTicks='0';missing.observations[3].gpuMs=null;
  missing.unmeasurableDraws=1;
  assert.throws(()=>analyzeRetainedPrimary(missing));
  missing.medianGpuMs=null;
  assert.equal(analyzeRetainedPrimary(missing).steadyTimingEstablished,false);
});
test('entry-v0 historical: retained stage source is regenerated from the shared current factory',async()=>{
  const stage=e.json('stage.json'),host=await loadRayTransport('specular');
  const ids=['specularPrepare','specularExpand','specularLighting','specularSolarLighting','specularCompose'];
  const metadata={schemaVersion:1,kind:'single-frame-specular-capture',validationErrors:[],
    frame:{viewWidth:788,viewHeight:559,targetWidth:788,targetHeight:559,viewOffsetX:0,viewSlot:0},
    transport:{plan:{recordStride:384},passGrouping:'grouped'},
    manifest:{stages:ids.map(id=>({id,entryPoint:'specularMain',code:'fn specularMain() {}',bindGroups:[stage.bindGroups[0]]}))}};
  assert.deepEqual(buildRetainedPrimaryStage(metadata,host),stage);
});
test('entry-v0 historical: shared-resource extraction keeps rebuilt Specular native control identity without waiving browser mismatch',()=>{
  const guard=e.json('resource-guard.json'),comparison=e.json('resource-comparison.json');
  assert.equal(guard.childId,22856);assert.equal(guard.exitCode,1);assert.equal(guard.failure,null);
  assert.deepEqual(guard.cleanupErrors,[]);assert.equal(guard.clockPolicy,'unaltered');
  assert.equal(guard.binarySha256,'33704bfe67fae2224e8a13dd655f8bee58c8c7ae21bc0efa7b8652fc26231323');
  const rows=e.get('resource-stdout.log').toString().trim().split(/\r?\n/).map(JSON.parse);
  const draws=rows.filter(r=>r.outputSha256);
  assert.equal(draws.length,8);
  for(const row of draws){
    assert.equal(row.outputSha256,comparison.referenceSha256);
    assert.equal(row.nonfiniteHalfWords,0);assert.equal(row.mismatchedHalfWords,460);
    assert.equal(row.exact,false);assert.equal(row.performanceAccepted,false);
  }
  assert.equal(comparison.imagesCompared,8);assert.equal(comparison.allNativeImagesIdentical,true);
  assert.equal(comparison.browserParityAccepted,false);
  assert.match(e.get('resource-stderr.log').toString(),/not bit-exact/);
});
