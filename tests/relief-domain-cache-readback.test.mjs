import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { analyzeReliefDomainCache, readReliefDomainCacheTiming } from '../tools/relief-domain-cache-readback.mjs';
import { analyzeReliefDomainSkipReadback } from '../tools/relief-domain-skip-readback.mjs';
import { buildReliefDomainCacheProducer } from '../tools/relief-domain-cache-producer.mjs';
import { buildReliefDomainCacheConsumer } from '../tools/relief-domain-cache-consumer.mjs';
const base = new URL('../docs/evidence/', import.meta.url), root = new URL('relief-domain-cache-gpu-20261107/', base);
const unzip = url => gunzipSync(readFileSync(url), { maxOutputLength: 4*1024*1024 });
const load = name => unzip(new URL(name+'.gz',root));
const sha = b => createHash('sha256').update(b).digest('hex');
const rawReport = load('report.json'), report = JSON.parse(rawReport);
const modelRaw = unzip(new URL('relief-radial-envelope-20261107/report.json.gz',base));
assert.equal(sha(modelRaw),'789fb8fbfbba75b435cb3aeaa294751cfaa920c7240c22b626b1029ca40b3e30');
const model=JSON.parse(modelRaw);
const { window }=await loadRayTransport('specular'), selector=window.EngineWgslModuleSelector;
const fixture = () => ({ headers:load('candidate-headers.bin'),records:load('candidate-records.bin'),queries:load('queries.bin'),
  admission:load('cache-admission.bin'),model,stats:load('normal-stats.bin'),steps:load('normal-steps.bin') });
test('actual split stages, GPU-only cache publication and exact roots independently replay',()=>{
  assert.equal(sha(rawReport),'e8cc40575091887d1135fc9af9024763627fb2994c54b6943b6f8a9e74051b01');
  assert.equal(report.ok,true);assert.equal(report.domainCache,true);assert.equal(report.timestamps,true);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.cleanupErrors,[]);
  for(const a of report.artifacts){assert.match(a.name,/^[a-z-]+\.(json|bin)$/);const b=load(a.name);assert.equal(b.length,a.bytes);assert.equal(sha(b),a.sha256);}
  const stages=JSON.parse(load('stages.json')), frame=unzip(new URL('relief-radial-domain-gpu-20261107/frame.bin.gz',base));
  const pointFrame=Float32Array.from({length:32},(_,i)=>frame.readFloatLE(i*4));
  const grid={width:32,height:16,stride:8,coordinate:{x:[33,479],y:[33,479]}};
  assert.deepEqual(buildReliefDomainCacheProducer(stages.reference,selector,{pointFrame,grid}),stages.producer);
  assert.deepEqual(buildReliefDomainCacheConsumer(stages.reference,selector),stages.candidate);
  assert.equal(sha(load('grid.bin')),'7400b0298f0de6936499bbd49066a84a246ed21d2a8fcfa814752fc632260cc5');
  const result=analyzeReliefDomainCache(fixture());assert.deepEqual(result,report.cacheAnalysis);
  assert.equal(result.supportedRecords,243);assert.equal(result.positiveRecords,202);assert.equal(result.overlap.positiveEvents,2661);
  assert.equal(result.fieldEscapes,0);assert.equal(result.safetyPassed,true);assert.equal(result.nonVacuous,true);
  const run=name=>Object.fromEntries(['roots','skipstats','recovery'].map(k=>[k,load(name+'-'+k+'.bin')]));
  const roots=analyzeReliefDomainSkipReadback({ queryIndices:model.segments.rays.map(r=>r.queryIndex),reference:load('reference-roots.bin'),
    canonicalStats:load('normal-stats.bin'),actual:run('candidate'),fallback:run('fallback'),zero:run('candidate-zero'),omitted:run('candidate-omitted'),recoverHits:true });
  assert.deepEqual(roots,report.skipAnalysis);assert.equal(roots.exactRoots,true);assert.equal(roots.loops+roots.recoveryLoops,2190);
  model.segments.rays.forEach((r,i)=>assert.equal(load('reference-roots.bin').readFloatLE(i*4),r.expectedRoot));
  for(const name of ['stale-frame','stale-source','missing-producer']){
    assert.deepEqual(load(name+'-roots.bin'),load('reference-roots.bin'));
    const counters=load(name+'-skipstats.bin');
    for(let i=0;i<12;i++){assert.equal(counters.readUInt32LE(i*16+4),0);assert.equal(counters.readUInt32LE(i*16+12),load('normal-stats.bin').readUInt32LE(i*16+4));}
  }
});
test('full producer-plus-consumer GPU cost is slower, never a performance acceptance',()=>{
  const producerLabels=new Set(['candidate','fallback','candidate-zero','stale-frame','stale-source','cost-b']);
  for(const [name,expected]of Object.entries(report.gpuRuns))assert.deepEqual(readReliefDomainCacheTiming(load(name+'-timestamps.bin'),producerLabels.has(name)),expected);
  const before=report.gpuRuns['cost-a-before'].combinedMs, after=report.gpuRuns['cost-a-after'].combinedMs, b=report.gpuRuns['cost-b'];
  assert.equal(report.gpuCost.beforeMs,before);assert.equal(report.gpuCost.afterMs,after);assert.equal(report.gpuCost.candidateMs,b.combinedMs);
  assert.equal(report.gpuCost.ratioToMeanReference,b.combinedMs/((before+after)/2));
  assert.ok(b.combinedMs>=b.producerMs+b.consumerMs);assert.ok(report.gpuCost.ratioToMeanReference>1.3);
  assert.equal(report.performanceAccepted,false);assert.equal(report.gpuCost.performanceAccepted,false);assert.equal(report.ordinaryAccepted,false);
});
test('cache identity, input, padding, field, extent and timestamp corruption cannot pass',()=>{
  for(const [name,offset,value]of [['headers',48,0],['headers',0,NaN],['headers',12,1],['headers',12*64,0],['records',16,0]]){
    const f=fixture();f[name].writeFloatLE(value,offset);assert.throws(()=>analyzeReliefDomainCache(f));
  }
  const f=fixture();f.records=f.records.subarray(0,-4);assert.throws(()=>analyzeReliefDomainCache(f));
  const timestamp=load('cost-b-timestamps.bin');timestamp.writeBigUInt64LE(0n,24);assert.throws(()=>readReliefDomainCacheTiming(timestamp,true));
  assert.throws(()=>readReliefDomainCacheTiming(Buffer.alloc(16),false));
  assert.throws(()=>readReliefDomainCacheTiming(Buffer.alloc(32),false),/Unmeasurable/);
  assert.throws(()=>readReliefDomainCacheTiming(Buffer.alloc(32),true),/Unmeasurable/);
});
test('failed initial entry-attribute compilation remains explicitly failed evidence',()=>{
  const bytes=unzip(new URL('failed-entry-attribute/report.json.gz',root));
  assert.equal(sha(bytes),'0046c289b2e7584491b69e1bf4ce3fac1424cea3308af836bd233ca50cb34e24');
  const failed=JSON.parse(bytes);assert.equal(failed.ok,false);assert.equal(failed.skipAnalysis,null);
  assert.ok(failed.errors.some(e=>e.includes('unexpected attributes')));
  const stage=JSON.parse(unzip(new URL('failed-entry-attribute/stages.json.gz',root))).producer;
  assert.equal((selector.maskStageComments(stage.code).match(/@compute/g)||[]).length,2);
});
