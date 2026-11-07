import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { analyzeBodyQueryProfile } from '../tools/body-query-profile-readback.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildBodyQueryRangeStage } from '../tools/body-query-profile-stage.mjs';
const root=new URL('../docs/evidence/body-query-profile-20261107/unstable-before-clock-observation/',import.meta.url);
const load=name=>gunzipSync(readFileSync(new URL(name+'.gz',root)),{maxOutputLength:4*1024*1024});
const sha=b=>createHash('sha256').update(b).digest('hex');
const raw=load('report.json'),report=JSON.parse(raw);
const fixture=()=>({queries:load('queries.bin'),expected:load('expected.bin'),outputs:Object.fromEntries(['warm','before','fullRange','ranges','after'].map(k=>[k,load(k+'-roots.bin')])),
  timing:load('timestamps.bin'),passes:JSON.parse(load('passes.json')),batchSize:512});
test('all11463queries/5719hits match reference; unstable calibration suppresses ratios and rankings',()=>{
  assert.equal(sha(raw),'0565f31941cee58302ae6af04dfeffb06b7c79ab0b8ff1381917d09368579e10');
  assert.equal(report.ok,true);assert.deepEqual(report.errors,[]);assert.deepEqual(report.cleanupErrors,[]);
  for(const a of report.artifacts){const b=load(a.name);assert.equal(b.length,a.bytes);assert.equal(sha(b),a.sha256);}
  const r=analyzeBodyQueryProfile(fixture());assert.equal(r.count,11463);assert.equal(r.positive,5719);assert.equal(r.misses,5744);
  assert.equal(r.exactRoots,true);assert.equal(r.batches,23);assert.equal(r.warmups,8);assert.equal(r.unmeasurableBatches,1);
  assert.equal(r.fullBeforeMs,23.59296);assert.equal(r.fullAfterMs,3.211264);assert.equal(r.measurementStable,false);
  assert.equal(r.fullRangeToDirectRatio,null);assert.equal(r.batchingOverheadRatio,null);assert.equal(r.rankingValid,false);assert.deepEqual(r.slowest,[]);
  assert.equal(r.performanceAccepted,false);
});
test('coverage, every output, tails and direct timestamp omissions reject',()=>{
  for(const name of ['warm','before','fullRange','ranges','after']){
    const f=fixture();f.outputs[name].writeUInt32LE(0x7fc0a111,0);assert.throws(()=>analyzeBodyQueryProfile(f));
  }
  const incomplete=fixture();incomplete.passes[10].first++;assert.throws(()=>analyzeBodyQueryProfile(incomplete));
  const sparse=fixture();delete sparse.passes[10];assert.throws(()=>analyzeBodyQueryProfile(sparse));
  const missing=fixture();delete missing.outputs.fullRange;assert.throws(()=>analyzeBodyQueryProfile(missing));
  const unmeasurable=fixture();unmeasurable.timing.writeBigUInt64LE(unmeasurable.timing.readBigUInt64LE(8*16),8*16+8);
  assert.throws(()=>analyzeBodyQueryProfile(unmeasurable),/unmeasurable/);
});
test('synthetic stable timing math never converts an unmeasurable range into zero-cost speedup',()=>{
  const f=fixture();f.timing=Buffer.alloc(f.passes.length*16);
  f.passes.forEach((row,i)=>{const start=BigInt(i+1)*50000000n,duration=row.name.startsWith('range-')?1000000n:10000000n;
    f.timing.writeBigUInt64LE(start,i*16);f.timing.writeBigUInt64LE(start+duration,i*16+8);});
  const r=analyzeBodyQueryProfile(f);assert.equal(r.measurementStable,true);assert.equal(r.fullRangeToDirectRatio,1);
  assert.equal(r.batchingOverheadRatio,2.3);assert.equal(r.rankingValid,true);assert.equal(r.performanceAccepted,false);
  f.timing.writeBigUInt64LE(f.timing.readBigUInt64LE(10*16),10*16+8);
  const unresolved=analyzeBodyQueryProfile(f);assert.equal(unresolved.unmeasurableBatches,1);assert.equal(unresolved.batchingOverheadRatio,null);
  assert.equal(unresolved.rankingValid,false);assert.equal(unresolved.rows[10].gpuMs,null);
});
test('instrumented full-query capture preserves all roots and owned passive clock observations',async()=>{
  const main=new URL('../',root),get=name=>gunzipSync(readFileSync(new URL(name+'.gz',main)),{maxOutputLength:4*1024*1024});
  const bytes=get('report.json');assert.equal(sha(bytes),'6d935682d80caf444de8772dced75f0adaeac559846e4fce95bfcfb593e761f8');
  const r=JSON.parse(bytes);assert.equal(r.ok,true);assert.deepEqual(r.errors,[]);assert.deepEqual(r.cleanupErrors,[]);
  for(const a of r.artifacts){const b=get(a.name);assert.equal(b.length,a.bytes);assert.equal(sha(b),a.sha256);}
  const stages=JSON.parse(get('stages.json')),{window}=await loadRayTransport('specular');
  assert.equal(sha(Buffer.from(stages.direct.code)),'69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc');
  assert.deepEqual(buildBodyQueryRangeStage(stages.direct,window.EngineWgslModuleSelector),stages.ranged);
  const result=analyzeBodyQueryProfile({queries:get('queries.bin'),expected:get('expected.bin'),outputs:Object.fromEntries(['warm','before','fullRange','ranges','after'].map(k=>[k,get(k+'-roots.bin')])),
    timing:get('timestamps.bin'),passes:JSON.parse(get('passes.json')),batchSize:512});assert.deepEqual(result,r.analysis);
  assert.equal(sha(get('queries.bin')),'0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d');
  assert.equal(sha(get('expected.bin')),'0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36');
  assert.equal(result.measurementStable,false);assert.equal(result.fullRangeToDirectRatio,null);assert.deepEqual(result.slowest,[]);
  const host=JSON.parse(get('host-phases.json'));assert.equal(host.length,result.rows.length);
  host.forEach((phase,i)=>{assert.equal(phase.name,result.rows[i].name);assert.ok(phase.completedMs>=phase.submittedMs);
    assert.equal(phase.queueFenceMs,phase.completedMs-phase.submittedMs);assert.equal(r.timingConsistency[i].hostQueueFenceMs,phase.queueFenceMs);});
  assert.ok(r.timingConsistency.every(row=>row.gpuExceedsHostMs===0||row.gpuExceedsHostMs===null));
  const clocks=JSON.parse(get('clock-observations.json'));assert.equal(clocks.available,true);assert.equal(clocks.closeObserved,true);
  assert.equal(clocks.timedOut,false);assert.equal(clocks.settingsModified,false);assert.equal(clocks.countersModified,false);
  assert.equal(clocks.rows.length,32);assert.equal(clocks.killAttempts.length,1);assert.equal(clocks.killAttempts[0].sent,true);
  const zero=get('zero-roots.bin');for(let i=0;i<11463;i++)assert.equal(zero.readFloatLE(i*4),-1);
  const omitted=get('omitted-roots.bin');for(let i=0;i<omitted.length;i+=4)assert.equal(omitted.readUInt32LE(i),0x7fc0a111);
  assert.equal(r.performanceAccepted,false);assert.equal(r.ordinaryAccepted,false);
});
