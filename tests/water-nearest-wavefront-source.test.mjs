import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createNearestWavefrontPlan,nearestWavefrontRecords} from '../engine/water/nearest-wavefront-contract.mjs';
import {extractUniqueFunction,extractUniqueStruct} from '../engine/water/wgsl-function-source.mjs';
import {createWaterTriangleNearestSource} from '../shaders/webgpu/water-triangle-nearest.mjs';
import {createCascadeReflectionAdmissionQuerySource} from '../shaders/webgpu/water-cascade-reflection-admission.mjs';
import {createWavefrontAuthSource,createWavefrontCollectSource,wavefrontInitSource,createWavefrontFallbackSource} from '../shaders/webgpu/water-nearest-wavefront.mjs';
import {wavefrontCandidateSource,wavefrontResolveSource} from '../shaders/webgpu/water-nearest-wavefront-candidates.mjs';

test('bounded plan fits portable buffers and reserves no unlimited per-ray product',()=>{
  const p=createNearestWavefrontPlan({queryCapacity:32768});
  assert.deepEqual(p.uniform,[65536,32768,256,2048]);
  assert.equal(p.queryBytes,3670016);assert.equal(p.queueBytes,1572896);assert.equal(p.hitBytes,6291456);
  assert.ok(Object.isFrozen(p));assert.ok(Object.isFrozen(p.uniform));
  assert.equal(createNearestWavefrontPlan({queryCapacity:32768,candidateCapacity:1}).candidateCapacity,1);
  for(const value of [0,-1,.5,NaN,Infinity,1048577])assert.throws(()=>createNearestWavefrontPlan({queryCapacity:value}),/capacity/);
  for(const value of [0,-1,.5,NaN,Infinity,1e9])assert.throws(()=>createNearestWavefrontPlan({queryCapacity:1,candidateCapacity:value}),/capacity/);
  assert.throws(()=>createNearestWavefrontPlan({queryCapacity:100,maxBufferSize:100}),/limits/);
  assert.throws(()=>createNearestWavefrontPlan({queryCapacity:100,maxComputeWorkgroupsPerDimension:1}),/limits/);
});

test('authentication prefix is the exact old launch proof, not an invented rounded start',()=>{
  const source=createWavefrontAuthSource({foldedSurface:true}),old=createWaterTriangleNearestSource({foldedSurface:true});
  const original=extractUniqueFunction(old,'waterTriangleNearest');
  const launch=extractUniqueFunction(source,'wavefrontLaunch');
  const prefix=launch.slice(0,launch.indexOf('  result.originLo='))
    .replace('fn wavefrontLaunch(','fn waterTriangleNearest(').replace('->WavefrontLaunch {','->WaterTriangleNearest {')
    .replace('var result:WavefrontLaunch;','var result:WaterTriangleNearest;');
  assert.equal(prefix,original.slice(0,original.indexOf('  var stack:array<u32,32>;')));
  assert.doesNotMatch(source,/fn waterTriangleNearestCandidate\(/);
  assert.match(source,/ctx.ids.w=3u/);assert.match(source,/q.spec.w>wavefrontLimits.w/);
});

test('candidate math stays byte-identical and generation IDs never become triangle ranges',()=>{
  const old=createWaterTriangleNearestSource();
  assert.equal(extractUniqueFunction(wavefrontCandidateSource,'waterTriangleNearestCandidate'),extractUniqueFunction(old,'waterTriangleNearestCandidate'));
  assert.equal(extractUniqueStruct(wavefrontCandidateSource,'WaterTriangleNearest'),extractUniqueStruct(old,'WaterTriangleNearest'));
  assert.doesNotMatch(wavefrontCandidateSource,/link.triangle<expected.z|link.triangle>=expected.w|expected.w<=expected.z/);
  assert.ok(wavefrontCandidateSource.indexOf('candidateHits[i]=out;')<wavefrontCandidateSource.indexOf('let queued='));
});

test('FIFO, original distances, budgets, strict order and exact fallback are retained',()=>{
  const collect=createWavefrontCollectSource();
  assert.match(collect,/workQueue.records\[q.links.y\].next=slot/);
  assert.match(collect,/if\(slot>=workQueue.capacity\)\{return;\}/);
  assert.match(collect,/q.ids.w=3u;queries\[i\]=q/);
  assert.match(collect,/q.counts.y>=q.spec.w/);assert.match(collect,/visit<q.spec.z/);
  assert.match(collect,/if\(q.counts.y>=q.spec.w\)\{q.ids.w=4u;q.counts.z=2u;queries\[i\]=q;return;\}/);
  assert.match(collect,/if\(pending!=0u\)\{q.ids.w=4u;q.counts.z=1u;queries\[i\]=q;return;\}/);
  assert.match(wavefrontCandidateSource,/!wavefrontCollectedContextValid\(q\)/);
  assert.match(wavefrontResolveSource,/!wavefrontCollectedContextValid\(q\)/);
  assert.equal((wavefrontResolveSource.match(/if\(q.ids.w==4u\)\{wavefrontResolveUnknown\(i,q.counts.x,q.counts.y\);return;\}/g)||[]).length,2);
  assert.match(collect,/WavefrontLink\(i,candidate,0xffffffffu,expected.y,q.counts.x,q.counts.y\)/);
  assert.match(wavefrontCandidateSource,/hit.visits=link.visits;hit.tested=link.tested/);
  assert.match(wavefrontCandidateSource,/0x80000000u\|hit.state/);
  assert.match(wavefrontResolveSource,/if\(state==0u\)\{wavefrontResolveUnknown\(i,link.visits,link.tested\);return;\}/);
  assert.doesNotMatch(collect,/fn waterTriangleNearestCandidate\(/);
  assert.match(wavefrontResolveSource,/best.distance.y<hit.distance.x/);
  assert.match(wavefrontResolveSource,/0x80000000u/);assert.match(wavefrontResolveSource,/at>=published/);
  const fallback=createWavefrontFallbackSource({foldedSurface:true});
  assert.equal(fallback.replace('  if(admissions[i].result.w!=0x80000000u){return;}\n',''),
    createCascadeReflectionAdmissionQuerySource({foldedSurface:true,nearestSurface:true}));
  assert.match(nearestWavefrontRecords,/records:array<WavefrontLink>/);
});

const stages=[['init',wavefrontInitSource],['candidate',wavefrontCandidateSource],['resolve',wavefrontResolveSource]];
for(const foldedSurface of [false,true])stages.push([`auth-${foldedSurface}`,createWavefrontAuthSource({foldedSurface})],
  [`collect-${foldedSurface}`,createWavefrontCollectSource({foldedSurface})],[`fallback-${foldedSurface}`,createWavefrontFallbackSource({foldedSurface})]);
const validator=fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url));
for(const [name,code] of stages){
  test(`${name} declares at most eight storage buffers`,()=>{assert.ok((code.match(/var<storage,/g)||[]).length<=8);});
  test(`${name} actual Naga validation only`,{skip:!existsSync(validator)&&'Naga unavailable'},()=>{
    const r=spawnSync(validator,[],{input:code,encoding:'utf8',timeout:30000});assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
  });
}
