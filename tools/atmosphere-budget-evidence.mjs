import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';
import {readRocketSunElevationCapture} from './rocket-sun-elevation-evidence.mjs';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export function validateAtmosphereFramePair(report,images){
  assert.ok([1,2,3].includes(report.schema));
  const warm=report.schema>=2?8:1,measured=report.schema>=2?32:3;
  assert.equal(report.warmFramesPerCohort,warm);
  if(report.schema>=2)assert.equal(report.measuredFramesPerCohort,measured);
  if(report.schema===3)assert.equal(report.transitionInclusive,true);
  const order=['canonical','candidate','candidate','canonical','canonical','candidate'];
  assert.deepEqual(report.order,order);assert.equal(report.cohorts.length,6);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
  const roles={canonical:[],candidate:[]},allRoles={canonical:[],candidate:[]},warmRoles={canonical:[],candidate:[]},cohortStats=[];let imageSha;
  for(const [index,cohort]of report.cohorts.entries()){
    assert.equal(cohort.index,index);assert.equal(cohort.role,order[index]);
    assert.equal(cohort.gpu.length,warm+measured);assert.equal(cohort.cpu.length,warm+measured);assert.equal(cohort.counters.length,warm+measured);
    for(const g of cohort.gpu){assert.ok(Number.isFinite(g.gpuFrameMs)&&g.gpuFrameMs>0);assert.equal(g.gpuPassTruncated,false);}
    for(const c of cohort.cpu)for(const key of ['submitMs','fencedMs'])assert.ok(Number.isFinite(c[key])&&c[key]>=0);
    for(const c of cohort.counters){assert.equal(c.buffers,0);assert.equal(c.textures,0);assert.equal(c.writeTextureCalls,0);}
    assert.equal(cohort.image.name,'frame-pair-'+report.name+'-'+index+'-'+cohort.role);
    const bytes=images[cohort.image.name];assert.equal(bytes.length,1024*640*4);
    assert.equal(sha(bytes),cohort.image.sha256);
    imageSha??=cohort.image.sha256;assert.equal(cohort.image.sha256,imageSha,'All six displayed frames must match');
    roles[cohort.role].push(...cohort.gpu.slice(warm).map(g=>g.gpuFrameMs));
    allRoles[cohort.role].push(...cohort.gpu.map(g=>g.gpuFrameMs));
    warmRoles[cohort.role].push(...cohort.gpu.slice(0,warm).map(g=>g.gpuFrameMs));
    cohortStats.push({index,role:cohort.role,...summarizeMs(cohort.gpu.slice(warm).map(g=>g.gpuFrameMs))});
  }
  const canonical=summarizeMs(roles.canonical),candidate=summarizeMs(roles.candidate);
  const medianRatio=candidate.medianMs/canonical.medianMs,p95Ratio=candidate.p95Ms/canonical.p95Ms;
  let extra={},accepted=medianRatio<=1.05&&p95Ratio<=1.05;
  if(report.schema===3){
    const allCanonical=summarizeMs(allRoles.canonical),allCandidate=summarizeMs(allRoles.candidate);
    const allMedianRatio=allCandidate.medianMs/allCanonical.medianMs,allP95Ratio=allCandidate.p95Ms/allCanonical.p95Ms;
    const warmCanonical=summarizeMs(warmRoles.canonical),warmCandidate=summarizeMs(warmRoles.candidate);
    const warmMaximumRatio=Math.max(...warmRoles.candidate)/Math.max(...warmRoles.canonical);
    const pairs=[[0,1],[3,2],[4,5]].map(([a,b])=>({canonicalCohort:a,candidateCohort:b,
      medianRatio:cohortStats[b].medianMs/cohortStats[a].medianMs}));
    const spreads=Object.fromEntries(['canonical','candidate'].map(role=>{
      const values=cohortStats.filter(c=>c.role===role).map(c=>c.medianMs);return [role,Math.max(...values)/Math.min(...values)];
    }));
    const measurementComparable=Object.values(spreads).every(v=>v<=1.05);
    accepted&&=allMedianRatio<=1.05&&allP95Ratio<=1.05&&warmMaximumRatio<=1.05&&pairs.every(p=>p.medianRatio<=1.05)&&measurementComparable;
    extra={allCanonical,allCandidate,allMedianRatio,allP95Ratio,warmCanonical,warmCandidate,warmMaximumRatio,pairs,cohortStats,sameRoleMedianSpread:spreads,measurementComparable};
  }
  return {name:report.name,canonical,candidate,medianRatio,p95Ratio,...extra,accepted};
}
export function validateAtmospherePairTiming(report,raw){
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.resourcesClosed,true);assert.equal(report.resourcesDestroyed,3);
  assert.equal(report.width,512);assert.equal(report.height,320);
  assert.equal(report.queryCount,48);assert.equal(report.bytes,384);assert.equal(raw.length,384);
  assert.equal(report.timestampUnit,'nanoseconds');
  const dispatches=report.dispatchesPerPass??1;
  assert.ok(Number.isSafeInteger(dispatches)&&dispatches>=1&&dispatches<=64);
  const order=['A','B','B','A','A','B'];assert.deepEqual(report.order,order);
  assert.equal(report.samples.length,24);
  const roles={canonical:[],candidate:[]};
  for(const [index,sample]of report.samples.entries()){
    const cohort=Math.floor(index/4),role=order[cohort]==='A'?'canonical':'candidate';
    assert.equal(sample.cohort,cohort);assert.equal(sample.sample,index%4);assert.equal(sample.role,role);
    assert.equal(sample.beginQuery,index*2);assert.equal(sample.endQuery,index*2+1);
    const begin=raw.readBigUInt64LE(index*16),end=raw.readBigUInt64LE(index*16+8);
    assert.ok(begin!==0xffffffffffffffffn&&end>begin&&end-begin<=BigInt(Number.MAX_SAFE_INTEGER));
    assert.equal(sample.beginNs,String(begin));assert.equal(sample.endNs,String(end));
    assert.equal(sample.durationNs,Number(end-begin));roles[role].push(sample.durationNs);
  }
  for(const role of Object.keys(roles))assert.deepEqual(report[role+'Ns'],roles[role]);
  const canonical=summarizeMs(roles.canonical.map(x=>x/1e6/dispatches)),candidate=summarizeMs(roles.candidate.map(x=>x/1e6/dispatches));
  return {dispatchesPerPass:dispatches,canonical,candidate,medianRatio:candidate.medianMs/canonical.medianMs,
    p95Ratio:candidate.p95Ms/canonical.p95Ms};
}
export function validateAtmosphereBudgetPair({name,report,baseline,candidate,canonicalSource,candidateSource}){
  assert.equal(report.metadata.name,name);
  assert.equal(report.metadata.mode,'same-frame-single-pass-budget-not-aerial-field');
  assert.equal(report.metadata.canonicalSha256,sha(canonicalSource));
  assert.equal(report.metadata.candidateSha256,sha(candidateSource));
  assert.notEqual(sha(canonicalSource),sha(candidateSource));
  assert.equal(report.width,512);assert.equal(report.height,320);assert.equal(report.bytesPerRow,4096);
  for(const [key,bytes]of [['canonical',baseline],['candidate',candidate]]){
    assert.equal(bytes.length,4096*320);assert.equal(report.raw[key+'Sha256'],sha(bytes));
  }
  const actual=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline,candidate});
  assert.deepEqual(report.analysis,actual,'Recompute raw HDR, never trust summary PASS');
  assert.equal(actual.status,'PASS');
  return {name,exact:baseline.equals(candidate),analysis:actual};
}

export async function readAtmosphereBudgetEvidence(directory,referenceDirectory){
  const root=resolve(directory),reference=resolve(referenceDirectory);
  const read=(base,file)=>readFile(resolve(base,'probe',file));
  const json=async(base,file)=>JSON.parse(await read(base,file));
  const [current,previous]=await Promise.all([
    readRocketSunElevationCapture(root,{budgeted:true}),readRocketSunElevationCapture(reference),
  ]);
  const settings=await json(root,'input-settings.json'),paired=settings.atmospherePairedTiming===true,framePaired=settings.atmosphereFramePairedTiming===true;
  delete settings.atmosphereQueryBudget;delete settings.atmospherePairedTiming;
  delete settings.atmosphereFramePairedTiming;
  assert.deepEqual(settings,await json(reference,'input-settings.json'),'Same physical/render settings');
  assert.ok((await read(root,'global-relief.bin')).equals(await read(reference,'global-relief.bin')),'Same terrain bytes');
  assert.deepEqual(await json(root,'fixture.json'),await json(reference,'fixture.json'),'Same mesh/camera fixture');
  const [canonicalSource,candidateSource]=await Promise.all([
    read(root,'budget-canonical-atmosphere.wgsl'),read(root,'budget-candidate-atmosphere.wgsl'),
  ]);
  assert.ok(!canonicalSource.includes('fn integrateAtmosphereSegmentBounded('));
  assert.ok(candidateSource.includes('fn integrateAtmosphereSegmentBounded('));
  const pairs=[],costs=[],componentTimings=[],frameTimings=[];
  for(const [index,state]of [...current.baseline,...current.states].entries()){
    const prior=[...previous.baseline,...previous.states][index];
    assert.equal(state.name,prior.name);assert.equal(state.elevation,prior.elevation);
    const name=state.elevation===undefined?'view-'+state.name:'sun-'+state.elevation+'-'+state.name;
    const report=await json(root,'hdr-'+name+'.json');
    const [baseline,candidate]=await Promise.all(['canonical','candidate'].map(role=>read(root,'hdr-'+name+'-'+role+'.bin')));
    pairs.push(validateAtmosphereBudgetPair({name,report,baseline,candidate,canonicalSource,candidateSource}));
    if(paired)componentTimings.push({name,...validateAtmospherePairTiming(await json(root,'pair-'+name+'.json'),await read(root,'pair-'+name+'.bin'))});
    if(framePaired){
      const frame=await json(root,'frame-pair-'+name+'.json'),images={};assert.equal(frame.name,name);
      for(const c of frame.cohorts)images[c.image.name]=await read(root,c.image.name+'.rgba');
      frameTimings.push(validateAtmosphereFramePair(frame,images));
    }
    const [before,after]=await Promise.all([read(reference,name+'.rgba'),read(root,name+'.rgba')]);
    costs.push({name,referenceMs:prior.gpu.medianMs,candidateMs:state.gpu.medianMs,
      ratio:state.gpu.medianMs/prior.gpu.medianMs,finalImageExact:before.equals(after)});
  }
  return {pairs,costs,componentTimings,frameTimings,allHdrAccepted:true,allFinalImagesExact:costs.every(s=>s.finalImageExact),
    pairedCompleteFrameAccepted:frameTimings.length===12&&frameTimings.every(s=>s.accepted),
    sequentialNonRegression:costs.every(s=>s.ratio<=1.05),
    limits:'Same-frame stored HDR; separate sequential frame costs are not paired stationarity, browser FPS, native or universal physical-error proof.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,4);
  console.log(JSON.stringify(await readAtmosphereBudgetEvidence(...process.argv.slice(2)),null,2));
}
