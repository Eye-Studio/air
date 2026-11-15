import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {validateAtmosphereFramePair} from './atmosphere-budget-evidence.mjs';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';
import vm from 'node:vm';
import {elideOpaquePairParent} from '../shaders/webgpu/point-pair-parent-elision.mjs';
import {buildTerrainFirstSunSource} from '../shaders/webgpu/terrain-first-sun-source.mjs';
import {buildPointZeroAngleSource} from '../shaders/webgpu/point-zero-angle-source.mjs';
import {buildParentZeroLongitudeSource} from '../shaders/webgpu/parent-zero-longitude-source.mjs';
import {readRocketSunElevationCapture} from './rocket-sun-elevation-evidence.mjs';
import {memoizePointStatistics} from './research/point-statistics-memo.mjs';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

export function validateMemoFrameCost(frame,images) {
  const result=validateAtmosphereFramePair(frame,images);
  for(const cohort of frame.cohorts)for(const g of cohort.gpu)
    assert.ok(Number.isFinite(g.gpuPassMs?.['pro-atmosphere'])&&g.gpuPassMs['pro-atmosphere']>=0);
  const cohorts=role=>frame.cohorts.filter(c=>c.role===role);
  const values=(role,key)=>cohorts(role).flatMap(c=>c.cpu.slice(8).map(x=>x[key]));
  const canonicalFence=summarizeMs(values('canonical','fencedMs'));
  const candidateFence=summarizeMs(values('candidate','fencedMs'));
  const fenceMedianRatio=candidateFence.medianMs/canonicalFence.medianMs;
  const fenceP95Ratio=candidateFence.p95Ms/canonicalFence.p95Ms;
  const atmo=cohorts('canonical').flatMap(c=>c.gpu.slice(8).map(g=>g.gpuPassMs['pro-atmosphere']));
  assert.ok(atmo.every(x=>Number.isFinite(x)&&x>=0));
  const canonicalAtmosphereMs=summarizeMs(atmo).medianMs;
  const materialBenefit=canonicalAtmosphereMs<0.5||result.medianRatio<=0.95;
  return {...result,canonicalAtmosphereMs,materialBenefit,fenceMedianRatio,fenceP95Ratio,
    accepted:result.accepted&&materialBenefit&&fenceMedianRatio<=1.05&&fenceP95Ratio<=1.05};
}

export async function readPointPairRhiEvidence(directory,{read:readPort=p=>readFile(resolve(directory,p)),terrainFirstSun=false,finiteAnglesRhi=false,pointStatisticsMemo=false}={}){
  assert.equal(typeof terrainFirstSun,'boolean');
  assert.equal(typeof finiteAnglesRhi,'boolean');assert.ok(!(finiteAnglesRhi&&terrainFirstSun));
  assert.equal(typeof pointStatisticsMemo,'boolean');assert.ok(!pointStatisticsMemo||!terrainFirstSun&&!finiteAnglesRhi);
  const read=n=>readPort('probe/'+n),json=async n=>JSON.parse(await read(n));
  const owner=JSON.parse(await readPort('owner.json'));assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  const settings=await json('input-settings.json');
  assert.equal(settings.pointPairParentElision,pointStatisticsMemo?undefined:!terrainFirstSun&&!finiteAnglesRhi);
  assert.equal(settings.atmosphereQueryBudget,pointStatisticsMemo?undefined:1e-4);
  assert.equal(settings.pointStatisticsMemo,pointStatisticsMemo?true:undefined);
  if(pointStatisticsMemo){assert.equal(settings.atmosphereOnly,true);assert.equal(settings.atmosphereBudget,false);}
  assert.equal(settings.finiteAnglesRhi,finiteAnglesRhi?true:undefined);
  assert.equal(settings.terrainFirstSun,terrainFirstSun?true:undefined);
  assert.equal(settings.reliefActorContext,undefined,'Actor-context workload cannot qualify point-pair isolation');
  assert.equal(settings.pairClockObservation,undefined,'Clock-correlation diagnostics are not performance qualification');
  assert.equal(settings.clockStateSelection,undefined,'Reduced diagnostic states cannot qualify full-scene performance');
  assert.ok(settings.pointPairAtmosphereOnly===undefined||settings.pointPairAtmosphereOnly===true);
  const atmosphereOnly=pointStatisticsMemo||settings.pointPairAtmosphereOnly===true;
  assert.ok(!terrainFirstSun||atmosphereOnly,'Terrain-first qualification must isolate atmosphere');
  assert.ok(!finiteAnglesRhi||atmosphereOnly,'Finite-angle qualification must isolate atmosphere');
  assert.equal(settings.nearGroundCamera,true);assert.equal(settings.sunElevationSweep,true);
  const scene=await readRocketSunElevationCapture(directory,{budgeted:!pointStatisticsMemo,read:readPort});
  const manifest=await json('point-pair-pipelines.json'),runtime=await json('point-pair-runtime.json');
  assert.equal(manifest.defaultActivated,false);assert.equal(runtime.defaultActivated,false);assert.equal(runtime.state,'ready');assert.equal(runtime.error,null);
  assert.ok(manifest.pipelines.length>0);assert.equal(runtime.affectedPipelines,manifest.pipelines.length);assert.equal(runtime.pipelines.length,manifest.pipelines.length);
  if(atmosphereOnly){
    assert.deepEqual(manifest.selectedEntryPoints,['atmosphereMain']);
    assert.deepEqual(runtime.selectedEntryPoints,['atmosphereMain']);
    assert.equal(manifest.pipelines.length,1);assert.equal(manifest.pipelines[0].entryPoint,'atmosphereMain');
  }else{assert.equal(manifest.selectedEntryPoints,undefined);assert.equal(runtime.selectedEntryPoints,undefined);}
  const context={window:{}};vm.runInNewContext((await read('source-shaders__webgpu__wgsl-module-selector.js')).toString(),context);
  const pipelineUse=[];
  for(const[index,row]of manifest.pipelines.entries()){
    assert.equal(row.index,index);assert.equal(row.layout,'explicit-shared');
    assert.equal(row.canonicalFile,`point-pair-${index}-canonical.wgsl`);assert.equal(row.candidateFile,`point-pair-${index}-candidate.wgsl`);assert.equal(row.diagnosticsFile,`point-pair-${index}-diagnostics.json`);
    const canonical=(await read(row.canonicalFile)).toString(),candidate=(await read(row.candidateFile)).toString();
    assert.equal(sha(canonical),row.canonicalSha256);assert.equal(sha(candidate),row.candidateSha256);
    const selector=context.window.EngineWgslModuleSelector;
    assert.equal(candidate,pointStatisticsMemo?memoizePointStatistics(canonical,selector):finiteAnglesRhi?buildParentZeroLongitudeSource(buildPointZeroAngleSource(canonical,selector.functionRange),selector)
      :(terrainFirstSun?buildTerrainFirstSunSource:elideOpaquePairParent)(canonical,selector.functionRange));
    assert.ok(!(await json(row.diagnosticsFile)).some(v=>v.type==='error'));
    for(const value of Object.values(row.apiWallMs))assert.ok(Number.isFinite(value)&&value>=0);
    const use=runtime.pipelines[index];for(const key of Object.keys(row))assert.deepEqual(use[key],row[key]);
    assert.ok(Number.isSafeInteger(use.setCounts.canonical)&&Number.isSafeInteger(use.setCounts.candidate));
    assert.ok(use.setCounts.canonical>=0&&use.setCounts.candidate>=0);
    assert.equal(use.setCounts.canonical>0,use.setCounts.candidate>0,'Used pipelines must execute in both roles');
    if(row.entryPoint==='atmosphereMain'){
      assert.equal(canonical.includes('fn integrateAtmosphereSegmentBounded('),!pointStatisticsMemo);
      assert.ok(use.setCounts.canonical>0);
    }
    pipelineUse.push({index,entryPoint:row.entryPoint,setCounts:use.setCounts,executed:use.setCounts.canonical>0});
  }
  assert.ok(pipelineUse.some(v=>v.entryPoint==='atmosphereMain'&&v.executed));
  const names=['ground','horizon','sky'],states=[];
  const stateNames=[...names.map(n=>'view-'+n),...[10,0,-5].flatMap(e=>names.map(n=>'sun-'+e+'-'+n))];
  for(const name of stateNames){
    const frame=await json('frame-pair-'+name+'.json'),images={};assert.equal(frame.name,name);assert.equal(frame.schema,3);assert.equal(frame.pointPairParentElision,!pointStatisticsMemo&&!terrainFirstSun&&!finiteAnglesRhi);
    assert.equal(frame.pointStatisticsMemo,pointStatisticsMemo?true:undefined);
    if(pointStatisticsMemo)assert.equal(frame.atmosphereOnly,true);
    assert.equal(frame.finiteAnglesRhi,finiteAnglesRhi?true:undefined);
    assert.equal(frame.terrainFirstSun,terrainFirstSun?true:undefined);
    assert.equal(frame.pairClockObservation,undefined,'Clock-correlation diagnostics are not performance qualification');
    assert.equal(frame.pointPairAtmosphereOnly,atmosphereOnly&&!pointStatisticsMemo?true:undefined);
    assert.equal(frame.skyCameraZeroAdmission,undefined);assert.equal(frame.cameraSolarMetadata,undefined);assert.equal(frame.atmosphereQuadratureReuse,undefined);
    let firstImageSha,baseHdr,firstHdr;
    for(const c of frame.cohorts){
      images[c.image.name]=await read(c.image.name+'.rgba');
      assert.ok(images[c.image.name].equals(await read(name+'.rgba')),'Paired image must match authenticated ordinary view/Sun state');
      assert.equal(c.firstImage.name,'first-frame-pair-'+name+'-'+c.index+'-'+c.role);
      const first=await read(c.firstImage.name+'.rgba');assert.equal(first.length,1024*640*4);assert.equal(sha(first),c.firstImage.sha256);
      firstImageSha??=sha(first);assert.equal(sha(first),firstImageSha);assert.equal(c.firstQualityGpu.length,4);
      for(const g of c.firstQualityGpu){assert.ok(g.gpuFrameMs>0&&Number.isFinite(g.gpuFrameMs));assert.equal(g.gpuPassTruncated,false);}
      for(const[field,firstPhase]of [['hdr',false],['firstHdr',true]]){
        const meta=c[field];assert.equal(meta.width,512);assert.equal(meta.height,320);assert.equal(meta.bytesPerRow,4096);assert.equal(meta.variant,c.role);
        assert.equal(meta.name,`${firstPhase?'first-':''}solar-pair-${name}-${c.index}-${c.role}`);
        const raw=await read(meta.name+'.hdr.bin');assert.equal(raw.length,4096*320);assert.equal(sha(raw),meta.sha256);
        if(firstPhase)firstHdr??=raw;else baseHdr??=raw;
        const analysis=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline:firstPhase?firstHdr:baseHdr,candidate:raw});
        assert.equal(analysis.status,'PASS');assert.ok(raw.equals(firstPhase?firstHdr:baseHdr),'Raw HDR must be exact');
        assert.deepEqual((firstPhase?frame.firstHdrAnalyses:frame.hdrAnalyses)[c.index],{index:c.index,role:c.role,analysis});
      }
    }
    states.push(pointStatisticsMemo?validateMemoFrameCost(frame,images):validateAtmosphereFramePair(frame,images));
  }
  const ready=await json('prepared-status.json');assert.equal(ready.core.state,'ready');assert.equal(ready.reflection.base,'ready');
  const final=await json('final-progress.json');assert.deepEqual(final.errors,[]);assert.deepEqual(final.diagnostics,[]);
  const horizon=states.find(v=>v.name==='sun-0-horizon');
  return {states,pipelineUse,scene,allStatesAccepted:states.every(v=>v.accepted),horizonMaterialGain:horizon.medianRatio<=.9,
    accepted:states.every(v=>v.accepted)&&horizon.medianRatio<=.9,
    ...(pointStatisticsMemo?{pointStatisticsMemo:true}:{}),
    ...(terrainFirstSun?{terrainFirstSun:true}:{}),...(finiteAnglesRhi?{finiteAnglesRhi:true}:{}),scope:'Frozen full-RHI image/HDR and paired frame cost only; not ordinary browser FPS, cold startup or native parity'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.ok(process.argv.length===3||process.argv.length===4&&['--terrain-first-sun','--finite-angles','--point-stats-memo'].includes(process.argv[3]));const report=await readPointPairRhiEvidence(process.argv[2],{terrainFirstSun:process.argv[3]==='--terrain-first-sun',finiteAnglesRhi:process.argv[3]==='--finite-angles',pointStatisticsMemo:process.argv[3]==='--point-stats-memo'});console.log(JSON.stringify(report,null,2));if(!report.accepted)process.exitCode=1;
}
