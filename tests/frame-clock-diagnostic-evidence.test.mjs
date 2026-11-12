import test from 'node:test';
import assert from 'node:assert/strict';
import {readFrameClockDiagnostic as read} from '../tools/frame-clock-diagnostic-evidence.mjs';
const names=['sun-10-sky','sun-0-ground','sun-0-horizon','sun--5-horizon'];
const roles=['canonical','candidate','candidate','canonical','canonical','candidate'];
function fixture(){
  const files=new Map([['owner.json',{code:0,passed:true,deadlineExpired:false}],
    ['probe/input-settings.json',{pairClockObservation:true,clockStateSelection:'failed-controls-v1',pointPairAtmosphereOnly:true,pointPairParentElision:true}]]);
  for(const name of names){
    const cohorts=roles.map((role,index)=>{
      const file='clock-pair-'+name+'-'+index+'.json';
      files.set('probe/'+file,{diagnosticOnly:true,frames:Array.from({length:40},(_,i)=>({index:i,hostStartMs:i*2,hostEndMs:i*2+1})),
        clockObservation:{command:'nvidia-smi',captureOnly:true,settingsModified:false,countersModified:false,closeObserved:true,timedOut:false,
          available:true,status:'captured',samplingIntervalMs:100,wallLimitMs:20000,closeLimitMs:2000,
          stdoutTruncated:false,stderrTruncated:false,stdoutBytesRetained:80,stdoutBytesObserved:80,incompleteStdoutBytes:0,
          stderr:'',errors:[],startedHostMs:0,stoppedHostMs:80,
          rows:[{hostMs:4,line:'2026/11/12 00:00:00,0,RTX,P0,1500 MHz,7000 MHz,50 %,100 W'}]}});
      return {index,role,clockObservationFile:file,
        gpu:Array.from({length:40},(_,i)=>({gpuFrameMs:1+i/100,gpuPassTruncated:false,gpuPassMs:{'pro-output':.1}})),
        cpu:Array.from({length:40},()=>({submitMs:1,fencedMs:2})),counters:Array.from({length:40},()=>({buffers:0,textures:0}))};
    });
    files.set('probe/frame-pair-'+name+'.json',{schema:3,name,pairClockObservation:true,pointPairAtmosphereOnly:true,pointPairParentElision:true,
      order:roles,warmFramesPerCohort:8,measuredFramesPerCohort:32,errors:[],diagnostics:[],cohorts});
  }
  return {files,read:path=>{assert.ok(files.has(path),'Unexpected read '+path);return JSON.stringify(files.get(path));}};
}

test('four states/six cohorts remain diagnostic, with raw coverage and steady GPU stats',async()=>{
  const f=fixture(),before=JSON.stringify([...f.files]);const r=await read('unused',{read:f.read});
  assert.equal(r.diagnosticOnly,true);assert.equal(r.performanceAcceptance,false);assert.equal(r.states.length,4);
  for(const state of r.states){assert.equal(state.cohorts.length,6);for(const c of state.cohorts){
    assert.equal(c.observation.frames.length,40);assert.equal(c.clockSummary.coverage.sampledFrames,1);
    assert.equal(c.gpu.steady.calls,32);assert.equal(c.gpu.steady.medianMs,1.23);assert.equal(c.gpu.steady.p95Ms,1.38);
  }}
  assert.equal(JSON.stringify([...f.files]),before);
});

test('markers, owner, cohort schedule, filenames and row counts reject corruption',async()=>{
  const changes=[f=>f.files.get('owner.json').deadlineExpired=true,
    f=>f.files.get('probe/input-settings.json').pairClockObservation=false,
    f=>f.files.get('probe/input-settings.json').clockStateSelection='other',
    f=>f.files.get('probe/input-settings.json').pointPairAtmosphereOnly=false,
    f=>f.files.get('probe/frame-pair-sun-10-sky.json').pairClockObservation=false,
    f=>f.files.get('probe/frame-pair-sun-10-sky.json').cohorts[1].role='canonical',
    f=>f.files.get('probe/frame-pair-sun-10-sky.json').cohorts[0].clockObservationFile='../other',
    f=>f.files.get('probe/frame-pair-sun-10-sky.json').cohorts[0].cpu.pop(),
    f=>f.files.get('probe/frame-pair-sun-10-sky.json').cohorts[0].gpu[0].gpuPassTruncated=true];
  for(const change of changes){const f=fixture();change(f);await assert.rejects(read('unused',{read:f.read}));}
});

test('incomplete frames, bad closure/limits, malformed CSV and clock order reject',async()=>{
  for(const change of [r=>r.frames.pop(),r=>r.diagnosticOnly=false,r=>r.clockObservation.closeObserved=false,
    r=>r.clockObservation.stdoutBytesRetained=65537,r=>r.clockObservation.rows[0].line='bad csv',
    r=>r.frames[1].hostStartMs=-1,r=>r.clockObservation.rows.push({hostMs:3,line:r.clockObservation.rows[0].line})]){
    const f=fixture();change(f.files.get('probe/clock-pair-sun-10-sky-0.json'));await assert.rejects(read('unused',{read:f.read}));
  }
});

test('bounded truncation remains explicit, never converted to performance acceptance',async()=>{
  const f=fixture(),raw=f.files.get('probe/clock-pair-sun-10-sky-0.json');raw.clockObservation.stdoutTruncated=true;
  raw.clockObservation.stdoutBytesObserved=100;raw.clockObservation.incompleteStdoutBytes=4;
  const r=await read('unused',{read:f.read});assert.equal(r.states[0].cohorts[0].clockSummary.observer.stdoutTruncated,true);
  assert.equal(r.performanceAcceptance,false);
});
