import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {reliefSplitSources} from '../tools/relief-split-source.mjs';
import {reliefQueueParallelWgsl} from '../shaders/webgpu/relief-queue-parallel.mjs';
import {withReliefWorkIdentity} from '../shaders/webgpu/relief-work-identity.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
const bytes=readFileSync(new URL('../docs/evidence/relief-work-provenance-20261112.json.gz',import.meta.url)),a=JSON.parse(gunzipSync(bytes)),read=n=>Buffer.from(a.files[n],'base64'),report=JSON.parse(read('report.json'));
test('actual stale work includes positive values but mismatching requests all reject',()=>{
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'f731294eb1f6a811036c693e2a89e75808a6a6b1df37c9f73ca57d6d6df394ad');
  assert.equal(report.passed,true);assert.equal(report.resourcesDestroyed,19);assert.deepEqual(report.errors,[]);
  const work=read('stale-source-work.bin'),tags=read('stale-source-tags.bin'),input=read('initial-input-2.bin'),actual=read('actual-2.bin');let positive=0,mismatch=0;
  for(let i=0;i<273;i++){
    const at=i*96;if(work.readUInt32LE(at+64)>0&&work.readFloatLE(at)>0){assert.equal(work.readUInt32LE(at+80),4);positive++;}
    if(!tags.subarray(at,at+96).equals(input.subarray(at,at+96)))mismatch++;
    assert.deepEqual(Array.from({length:4},(_,k)=>actual.readUInt32LE(1088+i*16+k*4)),[1,0,1,9]);
  }
  assert.equal(positive,272);assert.equal(mismatch,273);assert.equal(actual.readUInt32LE(8),0);
  assert.equal(report.samples[2].clear,0);assert.equal(report.samples[2].queries,273);
  // Recorded writer incorrectly called reservations evaluations. No field
  // dispatches execute in this variant; do not reuse that number as work done.
  assert.equal(report.samples[2].evaluatedQueries,273);
});
test('known negative scalar control never becomes a clear ray',()=>{
  const witness=JSON.parse(read('known-inside.json')),input=read('initial-input-1.bin'),actual=read('actual-1.bin');
  assert.ok(witness.values.every(v=>v< -1000));
  assert.deepEqual([0,4,8].map(k=>input.readFloatLE(k)),witness.origin);assert.deepEqual([16,20,24].map(k=>input.readFloatLE(k)),witness.direction);
  assert.equal(actual.readUInt32LE(1088+8),1);assert.equal(report.samples[1].clear,272);assert.equal(report.samples[1].unknown,1);
  for(let i=1;i<273;i++)assert.equal(actual.readUInt32LE(1088+i*16+8),0);
});
test('all identity shader sources match actual compilation and remain explicitly optional',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]),canonical=e.blob(e.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString(),selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const sources=reliefSplitSources(canonical,selector,{explicitLatitude:true,atanReserve:true,queueGuard:true,typedQueue:true,workIdentity:true});
  for(const key of ['radial','point','parent','compose'])assert.equal(sources[key],read(key+'.wgsl').toString());
  assert.equal(withReliefWorkIdentity(reliefQueueParallelWgsl),read('controller.wgsl').toString());
  assert.throws(()=>reliefSplitSources(canonical,selector,{workIdentity:true}));
  assert.throws(()=>withReliefWorkIdentity(withReliefWorkIdentity(reliefQueueParallelWgsl)));
});
