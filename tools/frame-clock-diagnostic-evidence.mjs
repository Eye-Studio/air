import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {summarizeFrameClockObservation} from './helpers/frame-clock-summary.mjs';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';

const names=['sun-10-sky','sun-0-ground','sun-0-horizon','sun--5-horizon'];
const order=['canonical','candidate','candidate','canonical','canonical','candidate'];
const finite=(value,label)=>assert.ok(Number.isFinite(value)&&value>=0,label);
const integer=(value,max,label)=>assert.ok(Number.isSafeInteger(value)&&value>=0&&value<=max,label);

function observerContract(raw){
  assert.equal(raw.diagnosticOnly,true);assert.equal(raw.frames.length,40);
  assert.equal(raw.failedFrame,undefined);assert.equal(raw.cleanupErrors,undefined);
  const clock=raw.clockObservation;assert.ok(clock&&typeof clock==='object');
  assert.equal(clock.command,'nvidia-smi');assert.equal(clock.captureOnly,true);
  assert.equal(clock.settingsModified,false);assert.equal(clock.countersModified,false);
  assert.equal(clock.closeObserved,true,'Owned observer closure required');assert.equal(clock.timedOut,false);
  assert.ok(['captured','unavailable'].includes(clock.status));assert.equal(clock.available,clock.status==='captured');
  assert.equal(clock.samplingIntervalMs,100);assert.equal(clock.wallLimitMs,20000);assert.equal(clock.closeLimitMs,2000);
  for(const key of ['stdoutTruncated','stderrTruncated'])assert.equal(typeof clock[key],'boolean');
  integer(clock.stdoutBytesRetained,65536,'Bounded retained stdout');
  integer(clock.stdoutBytesObserved,Number.MAX_SAFE_INTEGER,'Observed stdout');
  assert.ok(clock.stdoutBytesObserved>=clock.stdoutBytesRetained);
  integer(clock.incompleteStdoutBytes,65536,'Partial row byte count');
  assert.equal(typeof clock.stderr,'string');assert.ok(Buffer.byteLength(clock.stderr)<=2048);
  assert.ok(Array.isArray(clock.errors)&&clock.errors.length<=8&&clock.errors.every(e=>typeof e==='string'&&e.length<=512));
  assert.ok(Array.isArray(clock.rows)&&clock.rows.length<=4096);
  finite(clock.startedHostMs,'Observer start');finite(clock.stoppedHostMs,'Observer stop');
  assert.ok(clock.stoppedHostMs>=clock.startedHostMs);
  for(const [index,frame]of raw.frames.entries()){
    assert.equal(frame.index,index);assert.ok(frame.hostStartMs>=clock.startedHostMs&&frame.hostEndMs<=clock.stoppedHostMs);
  }
  for(const row of clock.rows)assert.ok(row.hostMs>=clock.startedHostMs&&row.hostMs<=clock.stoppedHostMs);
  if(clock.available){assert.ok(clock.rows.length>0);assert.deepEqual(clock.errors,[]);}
}

/** Deliberately NOT an ordinary frame-pair/image/performance qualification reader. */
export async function readFrameClockDiagnostic(directory,{read:readPort=p=>readFile(resolve(directory,p))}={}){
  const json=async path=>JSON.parse(await readPort(path));
  const owner=await json('owner.json');assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  const settings=await json('probe/input-settings.json');
  assert.equal(settings.pairClockObservation,true);assert.equal(settings.clockStateSelection,'failed-controls-v1');
  assert.equal(settings.pointPairAtmosphereOnly,true);assert.equal(settings.pointPairParentElision,true);
  const states=[];
  for(const name of names){
    const report=await json('probe/frame-pair-'+name+'.json');
    assert.equal(report.name,name);assert.equal(report.schema,3);assert.equal(report.pairClockObservation,true);
    assert.equal(report.pointPairAtmosphereOnly,true);assert.equal(report.pointPairParentElision,true);
    assert.deepEqual(report.order,order);assert.equal(report.warmFramesPerCohort,8);assert.equal(report.measuredFramesPerCohort,32);
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);assert.equal(report.cohorts.length,6);
    const cohorts=[];
    for(const [index,cohort]of report.cohorts.entries()){
      assert.equal(cohort.index,index);assert.equal(cohort.role,order[index]);
      for(const field of ['gpu','cpu','counters'])assert.ok(Array.isArray(cohort[field])&&cohort[field].length===40,field+' rows');
      for(const row of cohort.gpu){
        finite(row.gpuFrameMs,'GPU frame time');assert.ok(row.gpuFrameMs>0);assert.equal(row.gpuPassTruncated,false);
        assert.ok(row.gpuPassMs&&typeof row.gpuPassMs==='object');
        for(const value of Object.values(row.gpuPassMs))finite(value,'GPU pass time');
      }
      for(const row of cohort.cpu){finite(row.submitMs,'CPU submit');finite(row.fencedMs,'CPU fenced');}
      for(const row of cohort.counters){assert.ok(row&&typeof row==='object'&&!Array.isArray(row));for(const value of Object.values(row))integer(value,Number.MAX_SAFE_INTEGER,'Resource counter');}
      const file='clock-pair-'+name+'-'+index+'.json';assert.equal(cohort.clockObservationFile,file);
      const raw=await json('probe/'+file);observerContract(raw);
      const clockSummary=summarizeFrameClockObservation(raw);assert.deepEqual(clockSummary.errors,[],'Malformed clock evidence');
      cohorts.push({index,role:cohort.role,clockObservationFile:file,clockSummary,observation:raw,
        gpu:{all:summarizeMs(cohort.gpu.map(r=>r.gpuFrameMs)),warm:summarizeMs(cohort.gpu.slice(0,8).map(r=>r.gpuFrameMs)),
          steady:summarizeMs(cohort.gpu.slice(8).map(r=>r.gpuFrameMs))}});
    }
    states.push({name,cohorts});
  }
  return {diagnosticOnly:true,performanceAcceptance:false,states,
    scope:'Host receipt-clock diagnostic only; no historical causality, FPS, image or ordinary qualification acceptance'};
}
