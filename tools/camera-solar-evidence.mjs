import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';
import {validateAtmosphereFramePair} from './atmosphere-budget-evidence.mjs';
import {readRocketSunElevationCapture} from './rocket-sun-elevation-evidence.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export function analyzeCanonicalCohorts(report){
  assert.ok(report.schema===1||report.schema===2);
  const warm=report.schema===2?8:1,cohorts=[];
  for(const index of [0,3,4]){
    const c=report.cohorts[index];assert.equal(c.role,'canonical');assert.equal(c.index,index);
    const frames=c.gpu.slice(warm).map(g=>g.gpuFrameMs).sort((a,b)=>a-b);
    assert.equal(frames.length,report.schema===2?32:3);assert.ok(frames.every(v=>Number.isFinite(v)&&v>0));
    const middle=Math.floor(frames.length/2);
    cohorts.push({index,median:frames.length%2?frames[middle]:(frames[middle-1]+frames[middle])/2,maximum:frames.at(-1)});
  }
  const spread=key=>Math.max(...cohorts.map(c=>c[key]))/Math.min(...cohorts.map(c=>c[key]));
  return {cohorts,medianSpread:spread('median'),maximumSpread:spread('maximum'),
    limits:'Same canonical pipeline across three chronological cohorts. Small correlated samples; not proof of external noise, stationarity, confidence or permission to waive a failed candidate gate.'};
}
export function validateCameraSolarMetadata(bytes,role,{primaryDemand=false,costPolicy=false}={}){
  assert.equal(typeof primaryDemand,'boolean');
  assert.equal(typeof costPolicy,'boolean');assert.ok(!costPolicy||primaryDemand);
  assert.ok(['canonical','candidate'].includes(role));assert.equal(bytes.length,16);
  const values=Array.from({length:4},(_,i)=>bytes.readFloatLE(i*4));
  assert.ok(values.every(Number.isFinite));
  assert.deepEqual(values.slice(1,3),[0,0]);
  if(role==='canonical')assert.equal(values[3],0);
  else assert.ok(values[3]===1||primaryDemand&&values[3]===2||costPolicy&&values[3]===0);
  if(role==='canonical')assert.equal(values[0],0,'Canonical producer must remain suppressed');
  if(values[3]===2)assert.equal(values[0],0,'Empty demand must not retain optical depth');
  if(costPolicy&&values[3]===0)assert.equal(values[0],0,'Cost fallback must not retain optical depth');
  return values[0];
}

/** Read retained bytes independently; summary PASS fields are not acceptance. */
export async function readCameraSolarEvidence(directory,referenceDirectory){
  const root=resolve(directory),reference=resolve(referenceDirectory);
  const read=(base,file)=>readFile(resolve(base,'probe',file));
  const json=async(base,file)=>JSON.parse(await read(base,file));
  const [current,previous]=await Promise.all([root,reference].map(p=>readRocketSunElevationCapture(p,{budgeted:true})));
  const settings=await json(root,'input-settings.json');assert.equal(settings.cameraSolarMetadata,true);
  const primaryDemand=settings.cameraSolarPrimaryDemand===true;
  const costPolicy=settings.cameraSolarCostPolicy==='grazing-v3';
  if(settings.cameraSolarCostPolicy!==undefined)assert.equal(settings.cameraSolarCostPolicy,'grazing-v3');
  if(costPolicy)assert.equal(primaryDemand,true);
  delete settings.cameraSolarCostPolicy;
  const longFramePair=settings.cameraSolarLongFramePair===true;
  if(settings.cameraSolarLongFramePair!==undefined)assert.equal(settings.cameraSolarLongFramePair,true);
  if(longFramePair)assert.equal(primaryDemand,true);
  delete settings.cameraSolarLongFramePair;
  if(settings.cameraSolarPrimaryDemand!==undefined)assert.equal(settings.cameraSolarPrimaryDemand,true);
  delete settings.cameraSolarPrimaryDemand;
  delete settings.cameraSolarMetadata;
  assert.deepEqual(settings,await json(reference,'input-settings.json'),'Delivered physical/render settings unchanged');
  const costStates=costPolicy?[
    ...(await json(root,'view-sweep.json')).states.map(s=>({...s,sunDir:settings.frame.sunDir})),
    ...(await json(root,'sun-sweep.json')).states,
  ]:null;
  for(const file of ['global-relief.bin','fixture.json'])assert.ok((await read(root,file)).equals(await read(reference,file)),file);
  const original=await read(root,'camera-solar-canonical-direct.wgsl'),candidate=await read(root,'camera-solar-candidate-direct.wgsl');
  assert.notEqual(sha(original),sha(candidate));
  assert.ok(!original.includes('var<uniform> cameraSolarMetadata: vec4f;'));
  assert.ok(candidate.includes('var<uniform> cameraSolarMetadata: vec4f;'));
  const states=[];let skippedQueries=0,cachedQueries=0,disabledQueries=0;
  for(const [i,state]of [...current.baseline,...current.states].entries()){
    const prior=[...previous.baseline,...previous.states][i];
    assert.equal(state.name,prior.name);assert.equal(state.elevation,prior.elevation);
    const name=state.elevation===undefined?'view-'+state.name:'sun-'+state.elevation+'-'+state.name;
    const report=await json(root,'frame-pair-'+name+'.json'),images={};assert.equal(report.cameraSolarMetadata,true);
    assert.equal(report.cameraSolarPrimaryDemand===true,primaryDemand);
    assert.equal(report.cameraSolarCostPolicy==='grazing-v3',costPolicy);
    assert.equal(report.schema,longFramePair?2:1);
    if(primaryDemand)assert.deepEqual(report.inactiveCanonicalPassTimestamps,['camera-solar-demand','camera-solar-metadata']);
    let costEligible;
    if(costPolicy){
      const sample=costStates[i],axes=['x','y','z'];
      const radial=axes.map(k=>Math.fround(sample.view.camPos[k])-Math.fround(sample.view.bodyCenter[k]));
      const sun=axes.map(k=>Math.fround(sample.sunDir[k])),r=Math.hypot(...radial),s=Math.hypot(...sun);
      costEligible=Math.fround(settings.frame.enableAtmosphere)>.5&&r>0&&s>0
        &&Math.abs(radial.reduce((sum,v,k)=>sum+v/r*sun[k]/s,0))<.1;
    }
    let baseline;const hdr=[];
    for(const cohort of report.cohorts){
      images[cohort.image.name]=await read(root,cohort.image.name+'.rgba');
      const h=cohort.hdr;assert.equal(h.name,'solar-pair-'+name+'-'+cohort.index+'-'+cohort.role);
      assert.equal(h.variant,cohort.role);assert.equal(h.width,512);assert.equal(h.height,320);assert.equal(h.bytesPerRow,4096);
      assert.equal(h.primaryDemand===true,primaryDemand);
      assert.equal(h.costPolicy==='grazing-v3',costPolicy);
      const bytes=await read(root,h.name+'.hdr.bin'),metadata=await read(root,h.name+'.metadata.bin');
      assert.equal(bytes.length,4096*320);assert.equal(sha(bytes),h.sha256);assert.equal(sha(metadata),h.metadataSha256);
      const opticalDepth=validateCameraSolarMetadata(metadata,cohort.role,{primaryDemand,costPolicy});
      if(costPolicy&&cohort.role==='candidate'){
        assert.equal(metadata.readFloatLE(12)!==0,costEligible,'Actual metadata must match independently reconstructed packed-frame cost eligibility');
        if(!costEligible)for(const g of cohort.gpu){
          assert.ok(!Object.hasOwn(g.gpuPassMs,'camera-solar-demand'));
          assert.ok(!Object.hasOwn(g.gpuPassMs,'camera-solar-metadata'),'Disabled cost path must not encode even empty GPU passes');
        }
      }
      if(primaryDemand&&cohort.role==='candidate'){
        skippedQueries+=Number(metadata.readFloatLE(12)===2);
        cachedQueries+=Number(metadata.readFloatLE(12)===1);
        disabledQueries+=Number(metadata.readFloatLE(12)===0);
      }
      baseline??=bytes;
      const analysis=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline,candidate:bytes});
      assert.equal(analysis.status,'PASS');
      assert.deepEqual(report.hdrAnalyses[cohort.index],{index:cohort.index,role:cohort.role,analysis});
      hdr.push({index:cohort.index,exact:baseline.equals(bytes),opticalDepth,...(primaryDemand?{metadataFlag:metadata.readFloatLE(12)}:{})});
    }
    const timing=validateAtmosphereFramePair(report,images);
    const displayedBefore=await read(reference,name+'.rgba'),displayedAfter=await read(root,name+'.rgba');
    states.push({...timing,hdr,canonicalCohorts:analyzeCanonicalCohorts(report),deliveredImageExact:displayedBefore.equals(displayedAfter)});
  }
  assert.equal(states.length,12);
  if(primaryDemand)assert.ok(skippedQueries>0&&cachedQueries>0,'Both same-frame demanded and empty paths must actually execute');
  if(costPolicy)assert.ok(disabledQueries>0,'Cost bypass must actually execute');
  return {states,primaryDemand,costPolicy,longFramePair,allHdrAccepted:true,allHdrExact:states.every(s=>s.hdr.every(h=>h.exact)),
    ...(primaryDemand?{skippedQueries,cachedQueries,disabledQueries}:{}),
    pairedCompleteFrameAccepted:states.every(s=>s.accepted),allDeliveredImagesExact:states.every(s=>s.deliveredImageExact),
    limits:'Frozen single-device full-RHI ABBAAB, delivered atmosphere budget active in both roles. Not ordinary-browser FPS, dynamic exposure, native, XR or universal numerical proof.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,4);
  console.log(JSON.stringify(await readCameraSolarEvidence(...process.argv.slice(2)),null,2));
}
