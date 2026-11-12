import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {reliefQueueParallelWgsl} from '../shaders/webgpu/relief-queue-parallel.mjs';
import {reliefSplitSources} from '../tools/relief-split-source.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
const load=name=>{const bytes=readFileSync(new URL('../docs/evidence/'+name,import.meta.url));const a=JSON.parse(gunzipSync(bytes));return {bytes,read:n=>Buffer.from(a.files[n],'base64')};};
const positive=load('relief-parallel-typed-normal-20261112.json.gz'),negative=load('relief-parallel-typed-20261112.json.gz');
test('five typed atomic queue epochs preserve every reference ray tree count',()=>{
  assert.equal(createHash('sha256').update(positive.bytes).digest('hex'),'f9613e73d538bea94b69d84ff5c6e798b16c615f9d1eaf3def9f7fe1eabafb77');
  const old=load('relief-explicit-latitude-20261112.json.gz'),rays=JSON.parse(old.read('adaptive-final.json')),report=JSON.parse(positive.read('report.json'));
  assert.equal(report.parallel,true);assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  for(let i=0;i<5;i++){
    const b=positive.read('actual-'+i+'.bin');let queries=0;
    for(let ray=0;ray<273;ray++){const at=1088+ray*16;assert.equal(b.readUInt32LE(at),rays[ray].queries);assert.equal(b.readUInt32LE(at+4),rays[ray].leaves.length);assert.equal(b.readUInt32LE(at+8),0);assert.equal(b.readUInt32LE(at+12),7+i);queries+=b.readUInt32LE(at);}
    assert.equal(queries,12077);assert.equal(report.samples[i].unknown,0);assert.equal(b.readUInt32LE(31*32),0);
  }
});
test('typed atomic overflow, stale epoch and incomplete drain stay fail-closed',()=>{
  assert.equal(createHash('sha256').update(negative.bytes).digest('hex'),'148eb6ad06082262a7f94ffbb4a084ff9600ad7feabe752f69124a1e10f02490');
  const report=JSON.parse(negative.read('report.json'));assert.equal(report.passed,true);
  for(let i=0;i<5;i++){
    const b=negative.read('actual-'+i+'.bin'),s=report.samples[i];let reserved=0;
    for(let ray=0;ray<273;ray++){const at=1088+ray*16;reserved+=b.readUInt32LE(at);if(i>=1&&i<=3)assert.ok(b.readUInt32LE(at+8)!==0||s.pending||s.fault);}
    assert.equal(reserved,273+s.counts.reduce((a,b)=>a+b,0));
    if(i>=1&&i<=3)assert.equal(s.clear,0);else assert.equal(s.clear,273);
  }
  assert.equal(report.samples[3].queries-report.samples[3].evaluatedQueries,546);
});
test('typed metadata is integer-valued in every compiled controller/stage ABI',()=>{
  assert.equal(positive.read('controller.wgsl').toString(),reliefQueueParallelWgsl);assert.equal(negative.read('controller.wgsl').toString(),reliefQueueParallelWgsl);
  assert.ok(!reliefQueueParallelWgsl.includes('bitcast<u32>(c.ro.w)'));
  const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]),canonical=e.blob(e.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString(),selector=readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const sources=reliefSplitSources(canonical,selector,{explicitLatitude:true,atanReserve:true,queueGuard:true,typedQueue:true});
  for(const key of ['radial','point','parent','compose'])assert.equal(sources[key],positive.read(key+'.wgsl').toString());
  assert.throws(()=>reliefSplitSources(canonical,selector,{typedQueue:true}));
});
test('failed global-CAS experiment remains failed rather than relabeled accepted',()=>{
  const failed=load('relief-parallel-cas-failed-20261112.json.gz');assert.equal(JSON.parse(failed.read('probe/report.json')).passed,false);
  const b=failed.read('probe/actual-0.bin');let unknown=0;for(let r=0;r<273;r++)if(b.readUInt32LE(1088+r*16+8))unknown++;
  assert.equal(unknown,104);
});
