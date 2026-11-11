import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';
import {getRocketSpecularLightCases} from './rocket-specular-light-evidence.mjs';

const sequence=['reference','candidate','candidate','reference','reference','candidate'];
const passes=['pro-trace','direct-tiled-light-transport','specular-tiled-light-transport','pro-atmosphere'];
const sha=b=>createHash('sha256').update(b).digest('hex');
function checkBudget(budget){
  assert.equal(budget.limitBytes,2*1024**3);assert.ok(Number.isSafeInteger(budget.peakBytes)&&budget.peakBytes>0&&budget.peakBytes<=budget.limitBytes);
  assert.ok(Number.isSafeInteger(budget.liveBytes));
  assert.ok(Number.isSafeInteger(budget.created)&&Number.isSafeInteger(budget.destroyed)&&budget.destroyed>=0&&budget.created>=budget.destroyed);
  assert.equal(budget.live.length,budget.created-budget.destroyed);
  assert.equal(budget.live.reduce((sum,row)=>{assert.ok(Number.isSafeInteger(row.bytes)&&row.bytes>=0);return sum+row.bytes;},0),budget.liveBytes);
  assert.ok(budget.liveBytes>=0&&budget.liveBytes<=budget.peakBytes);
}

/** All-state same-device GPU gate, not browser FPS or whole-product acceptance. */
export function validateRocketSpecularRetainedPair({report,cleanup,settings,images}){
  const cases=getRocketSpecularLightCases();
  const batch=settings.specularShadowBatch===true;
  const receiverLoop=settings.specularShadowStorage==='external-f32-v3/384+180/receiver-loop';
  const portable=receiverLoop||settings.specularShadowStorage==='external-f32-v2/384+180/scene-no-water';
  const external=portable||settings.specularShadowStorage==='external-f32-v1/384+180';
  if(settings.specularShadowStorage!==undefined){
    assert.equal(external,true,'Known external flag ABI required');assert.equal(batch,true);
    assert.equal(report.specularShadowStorage,settings.specularShadowStorage);
    assert.deepEqual(report.specularShadowResourceContract,settings.specularShadowResourceContract);
    const contract=settings.specularShadowResourceContract;
    assert.equal(contract.storage,'external-f32');assert.equal(contract.recordStride,384);
    assert.equal(contract.flagStride,180);assert.equal(contract.flagLanesPerRecord,45);
    assert.equal(contract.group,2);assert.equal(contract.binding,2);assert.equal(contract.defaultEnabled,false);
    assert.deepEqual(contract.stages,['specularShadowQuery','specularLighting']);
    if(portable){
      assert.deepEqual(contract.excludedSceneBindings,[17]);
      if(receiverLoop)assert.equal(contract.queryScheduling,'receiver-loop');
      else assert.equal(contract.queryScheduling,undefined,'Receiver loop requires its own capture marker');
      assert.equal(report.specularStorageLimits.device,8,'Actual enabled standard device limit required');
      assert.ok(Number.isInteger(report.specularStorageLimits.adapter)&&report.specularStorageLimits.adapter>=8);
    }
  }else assert.equal(report.specularShadowStorage,undefined,'External flags require explicit input ABI');
  if(batch)assert.equal(report.specularShadowBatch,true,'Explicit batch report required');
  else assert.notEqual(report.specularShadowBatch,true,'Batch requires its own source/layout admission');
  assert.equal(settings.specularRetainedPair,true);assert.equal(settings.specularLocalShadowQueries,true);
  assert.equal(report.schema,1);assert.equal(report.diagnosticOnly,true);
  assert.deepEqual(report.sequence,sequence);assert.deepEqual(report.cases,cases);assert.equal(report.cohorts.length,6);
  assert.deepEqual(report.device,{physicalDeviceRequests:1,borrowedDeviceReturns:1});
  assert.equal(report.lease.physicalSameDevice,true);assert.equal(report.lease.sharedPipelineCache,true);
  assert.equal(report.lease.acquireCalls,2);assert.equal(report.lease.acquisitions,2);assert.equal(report.lease.releases,0);
  assert.equal(report.cache.pending,0);assert.ok(report.cache.hits>0);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);checkBudget(report.budget);checkBudget(cleanup.budget);
  const scratch=report.budget.live.filter(row=>row.label==='specular-tile-scratch').map(row=>row.bytes).sort((a,b)=>a-b);
  assert.deepEqual(scratch,[384*256*256,(external?384:batch?576:448)*256*256],'Both real transport scratch layouts must be resident');
  const flags=report.budget.live.filter(row=>row.label==='specular-query-flags').map(row=>row.bytes);
  assert.deepEqual(flags,external?[180*256*256]:[],'External arena must be real and layout-specific');
  assert.deepEqual(cleanup.failures,[]);assert.equal(cleanup.lease.releases,2);
  assert.equal(cleanup.budget.liveBytes,0);assert.equal(cleanup.budget.live.length,0);
  assert.equal(cleanup.budget.created,cleanup.budget.destroyed);
  for(const name of ['reference','candidate']){
    const before=report.lease.owners[name],after=cleanup.lease.owners[name];
    assert.equal(before.acquired,true);assert.equal(before.cacheShared,true);assert.equal(before.released,false);
    assert.equal(before.error,null);assert.equal(before.factorySnapshot.leased,true);
    assert.equal(after.released,true);assert.equal(after.error,null);assert.equal(after.factorySnapshot.leased,false);
  }
  const samples=Object.fromEntries(sequence.map(name=>[name,cases.map(()=>[])]));
  const cpu=Object.fromEntries(sequence.map(name=>[name,cases.map(()=>[])]));
  const phase=Object.fromEntries(sequence.map(name=>[name,cases.map(()=>Object.fromEntries(passes.map(pass=>[pass,[]])))]));
  for(const [index,cohort]of report.cohorts.entries()){
    assert.equal(cohort.index,index);assert.equal(cohort.owner,sequence[index]);
    assert.equal(cohort.specularLocalShadowQueries,cohort.owner==='candidate');
    if(batch)assert.equal(cohort.specularShadowBatch,cohort.owner==='candidate');
    if(external)assert.equal(cohort.specularShadowStorage,cohort.owner==='candidate'?settings.specularShadowStorage:null);
    assert.equal(cohort.ready.core.state,'ready');assert.equal(cohort.ready.reflection.base,'ready');
    assert.equal(cohort.ready.source.current,'point-pair-v3-v4');assert.equal(cohort.ready.source.error,null);
    assert.equal(cohort.ready.gpuTiming.available,true);assert.equal(cohort.states.length,10);
    for(const [caseIndex,state]of cohort.states.entries()){
      assert.equal(state.index,caseIndex);assert.deepEqual([state.lineCount,state.shadowMode,state.headlampIntensity],cases[caseIndex]);
      assert.deepEqual(state.view,settings.view);assert.equal(state.gpu.length,40);assert.equal(state.cpu.length,28);assert.equal(state.counters.length,28);
      // The selected renderer allocates FrameUniforms as31 vec4f, not the128-word diagnostic test fixture.
      const u=state.uniforms;assert.equal(u.format,'cpu-f32-u32/v1');assert.equal(u.wordCount,31*4);
      assert.equal(u.words.length,31*4);assert.ok(Array.from(u.words).every(n=>Number.isSafeInteger(n)&&n>=0&&n<=0xffffffff));
      const words=new Float32Array(new Uint32Array(u.words).buffer);
      assert.deepEqual([words[90],words[14],words[35]],cases[caseIndex]);
      assert.deepEqual([words[13],words[18],words[98],words[88],words[87]],[1,1,0,0,0]);
      for(const frame of state.gpu){assert.ok(Number.isFinite(frame.gpuFrameMs)&&frame.gpuFrameMs>0);assert.equal(frame.gpuPassTruncated,false);
        for(const pass of passes)assert.ok(Number.isFinite(frame.gpuPassMs[pass])&&frame.gpuPassMs[pass]>0);}
      for(const row of state.cpu)for(const key of ['submitMs','fencedMs'])assert.ok(Number.isFinite(row[key])&&row[key]>=0);
      for(const row of state.counters)for(const key of ['buffers','textures','writeTextureCalls'])assert.equal(row[key],0);
      const name=`retained-${index}-light-${caseIndex}`;assert.equal(state.image.name,name);
      const image=images[name];assert.equal(image.length,1024*640*4);assert.equal(sha(image),state.image.sha256);
      assert.ok(image.equals(images[`retained-0-light-${caseIndex}`]),'All retained raw reference/candidate frames must match');
      samples[cohort.owner][caseIndex].push(...state.gpu.slice(12).map(row=>row.gpuFrameMs));
      cpu[cohort.owner][caseIndex].push(...state.cpu.map(row=>row.submitMs));
      for(const pass of passes)phase[cohort.owner][caseIndex][pass].push(...state.gpu.slice(12).map(row=>row.gpuPassMs[pass]));
    }
    assert.ok(images[`retained-${index}-light-0`].equals(images[`retained-${index}-light-6`]),'Repeated state must remain exact');
  }
  let changed=0;const lit=images['retained-0-light-0'],idle=images['retained-0-light-1'];
  for(let i=0;i<lit.length;i+=4)if(lit[i]!==idle[i]||lit[i+1]!==idle[i+1]||lit[i+2]!==idle[i+2])changed++;
  assert.ok(changed>100,'Actual active light witness required');
  const states=cases.map((value,index)=>{
    for(const name of ['reference','candidate'])assert.equal(samples[name][index].length,84);
    const reference=summarizeMs(samples.reference[index]),candidate=summarizeMs(samples.candidate[index]);
    return{index,case:value,reference,candidate,medianRatio:candidate.medianMs/reference.medianMs,p95Ratio:candidate.p95Ms/reference.p95Ms,
      cpuReference:summarizeMs(cpu.reference[index]),cpuCandidate:summarizeMs(cpu.candidate[index]),
      passes:Object.fromEntries(passes.map(pass=>[pass,{reference:summarizeMs(phase.reference[index][pass]),candidate:summarizeMs(phase.candidate[index][pass])}]))};
  });
  return{states,...(batch?{specularShadowBatch:true}:{}),...(external?{specularShadowStorage:settings.specularShadowStorage}:{}),activeWitnessPixels:changed,gpuWithinFivePercent:states.every(s=>s.medianRatio<=1.05&&s.p95Ratio<=1.05),
    promotionAccepted:false,logicalPeakBytes:report.budget.peakBytes,
    limits:'Same-device retained QA-owner ten-state ABBAAB GPU gate; not browser FPS, character-present, native or whole-product acceptance.'};
}
