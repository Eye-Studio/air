import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildReliefDomainMaskStages } from '../tools/relief-domain-mask-stages.mjs';
import { analyzeReliefDomainMaskCompletion } from '../tools/relief-domain-mask-readback.mjs';
import { analyzeReliefDomainSkipReadback } from '../tools/relief-domain-skip-readback.mjs';
import { analyzeReliefDomainCache, readReliefDomainCacheTiming } from '../tools/relief-domain-cache-readback.mjs';
const base=new URL('../docs/evidence/',import.meta.url),root=new URL('relief-domain-masked-gpu-20261107/',base);
const unzip=url=>gunzipSync(readFileSync(url),{maxOutputLength:4*1024*1024}),load=name=>unzip(new URL(name+'.gz',root));
const sha=b=>createHash('sha256').update(b).digest('hex');
const raw=load('report.json'),report=JSON.parse(raw);
const modelRaw=unzip(new URL('relief-radial-envelope-20261107/report.json.gz',base));
assert.equal(sha(modelRaw),'789fb8fbfbba75b435cb3aeaa294751cfaa920c7240c22b626b1029ca40b3e30');
const model=JSON.parse(modelRaw),{window}=await loadRayTransport('specular');
const fixture=(prefix='candidate')=>({completion:load(prefix+'-completion.bin'),admission:load('cache-admission.bin'),roots:load(prefix+'-roots.bin'),
  reference:load('reference-roots.bin'),recovery:load(prefix+'-recovery.bin'),canonicalStats:load('normal-stats.bin')});
test('executed GPU mask publishes eight queries and canonically recovers four exact hits',()=>{
  assert.equal(sha(raw),'4ff0ef0f6ae1ce6f5962216ed1a2873e8e58905018e3f53bbd6d32ad3b0ec74f');
  assert.equal(report.ok,true);assert.equal(report.domainMasked,true);assert.deepEqual(report.errors,[]);assert.deepEqual(report.cleanupErrors,[]);
  for(const a of report.artifacts){assert.match(a.name,/^[a-z-]+\.(bin|json)$/);const b=load(a.name);assert.equal(b.length,a.bytes);assert.equal(sha(b),a.sha256);}
  const stages=JSON.parse(load('stages.json')),built=buildReliefDomainMaskStages(stages.reference,window.EngineWgslModuleSelector);
  assert.deepEqual(built.fast,stages.candidate);assert.deepEqual(built.fallback,stages.maskedFallback);
  const mask=analyzeReliefDomainMaskCompletion(fixture());assert.deepEqual(mask,{completed:8,deferred:4,recoveryCalls:4,recoveryLoops:451,exactRoots:true,performanceAccepted:false});
  const run=name=>Object.fromEntries(['roots','skipstats','recovery'].map(k=>[k,load(name+'-'+k+'.bin')]));
  const roots=analyzeReliefDomainSkipReadback({queryIndices:model.segments.rays.map(r=>r.queryIndex),reference:load('reference-roots.bin'),canonicalStats:load('normal-stats.bin'),
    actual:run('candidate'),fallback:run('fallback'),zero:run('candidate-zero'),omitted:run('candidate-omitted'),recoverHits:true});
  assert.deepEqual(roots,report.skipAnalysis);assert.equal(roots.loops+roots.recoveryLoops,2190);assert.equal(roots.exactRoots,true);
  const cache=analyzeReliefDomainCache({headers:load('candidate-headers.bin'),records:load('candidate-records.bin'),queries:load('queries.bin'),admission:load('cache-admission.bin'),
    model,stats:load('normal-stats.bin'),steps:load('normal-steps.bin')});assert.deepEqual(cache,report.cacheAnalysis);
  model.segments.rays.forEach((r,i)=>assert.equal(load('reference-roots.bin').readFloatLE(i*4),r.expectedRoot));
  for(const name of ['missing-fast','stale-completion']){
    assert.deepEqual(load(name+'-roots.bin'),load('reference-roots.bin'));
    for(let i=0;i<12;i++){assert.equal(load(name+'-recovery.bin').readUInt32LE(i*16),1);assert.equal(load(name+'-recovery.bin').readUInt32LE(i*16+4),load('normal-stats.bin').readUInt32LE(i*16+4));}
  }
  assert.deepEqual(analyzeReliefDomainMaskCompletion(fixture('missing-fast'),{missingFast:true}),
    {completed:0,deferred:12,recoveryCalls:12,recoveryLoops:4192,exactRoots:true,performanceAccepted:false});
});
test('six GPU timestamps count producer, fast, fallback and both gaps; total cost is rejected',()=>{
  for(const [name,value]of Object.entries(report.gpuRuns)){
    const phased=['candidate','fallback','cost-b'].includes(name);
    assert.deepEqual(readReliefDomainCacheTiming(load(name+'-timestamps.bin'),phased,phased),value);
  }
  const b=report.gpuRuns['cost-b'],before=report.gpuRuns['cost-a-before'].combinedMs,after=report.gpuRuns['cost-a-after'].combinedMs;
  assert.ok(b.combinedMs>=b.producerMs+b.consumerMs+b.fallbackMs);
  assert.equal(report.gpuCost.ratioToMeanReference,b.combinedMs/((before+after)/2));assert.ok(report.gpuCost.ratioToMeanReference>1.3);
  assert.equal(report.performanceAccepted,false);assert.equal(report.gpuCost.performanceAccepted,false);assert.equal(report.ordinaryAccepted,false);
});
test('completion, canonical baseline, recovery and root mutations cannot underreport or skip work',()=>{
  for(const [name,offset,value]of [['completion',0,0],['completion',192,0],['recovery',0,1],['recovery',8,1],['canonicalStats',0,0],['canonicalStats',12,1],['canonicalStats',192,0]]){
    const f=fixture();f[name].writeUInt32LE(value,offset);assert.throws(()=>analyzeReliefDomainMaskCompletion(f));
  }
  const f=fixture();f.roots.writeFloatLE(NaN,0);assert.throws(()=>analyzeReliefDomainMaskCompletion(f));
  assert.throws(()=>analyzeReliefDomainMaskCompletion(fixture(),{missingFast:true}));
});
test('unmeasurable zero-work control is retained as a failed measurement, not zero cost',()=>{
  const failedRaw=unzip(new URL('unmeasurable-zero-control/report.json.gz',root));
  assert.equal(sha(failedRaw),'a36a5b00f2b3e28f4a61a19a9613513d46a8f383dcabde484b1598098d97510a');
  const failed=JSON.parse(failedRaw);assert.equal(failed.ok,false);assert.equal(failed.gpuCost,null);
  assert.ok(failed.errors.some(e=>e.includes('Fallback timestamp order/duration differs')));
  assert.throws(()=>readReliefDomainCacheTiming(unzip(new URL('unmeasurable-zero-control/candidate-zero-timestamps.bin.gz',root)),true,true));
});
