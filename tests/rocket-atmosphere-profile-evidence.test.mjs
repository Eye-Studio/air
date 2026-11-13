import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifyRocketAtmosphereProfile} from '../tools/rocket-atmosphere-profile-evidence.mjs';

const dir=new URL('../docs/evidence/rocket-atmosphere-nsight-ranges-20261113/',import.meta.url);
const read=name=>readFileSync(new URL(name,dir),'utf8');
function fixture(){return{guard:JSON.parse(read('guard.json')),ready:JSON.parse(read('profile-ready.json')),
  events:read('D3DPERF_EVENTS.xls'),regimes:read('GPUTRACE_REGIMES.xls'),log:read('capture.stdout.log'),frame:read('FRAME.xls')};}
test('actual steady export retains timing records and missing counters without zero filling or FPS acceptance',()=>{
  const result=verifyRocketAtmosphereProfile(fixture());
  assert.equal(result.eventRecords,102);assert.equal(result.passes['pro-atmosphere'].records,12);
  assert.ok(Math.abs(result.passes['pro-atmosphere'].meanMs-71.797525)<1e-9);
  assert.equal(result.exportedCaptureFrameMs,1531.88);
  assert.deepEqual(result.counters['pro-atmosphere'].sm,{available:[45.7873],missingRecords:11});
  assert.deepEqual(result.counters['pro-atmosphere'].dram,{available:[.569173],missingRecords:11});
  assert.equal(result.missingSelectedMetricCells,182);assert.equal(result.samplingDropWarning,true);
  assert.equal(result.counterCoverageComplete,false);assert.equal(result.performanceAccepted,false);
});
test('failed owner, wrong runtime identity, unfinished readiness and unsupported source sampling reject',()=>{
  for(const mutate of [f=>f.guard.profilerExit=1,f=>f.guard.cleanupErrors.push('cleanup failed'),
    f=>f.guard.targetModules[0].sha256='0'.repeat(64),f=>f.ready.readiness.core.state='compiling',
    f=>f.guard.sourceSampling=true,f=>f.guard.shaderPipelineCollection=true,f=>f.ready.token='other']){
    const f=fixture();mutate(f);assert.throws(()=>verifyRocketAtmosphereProfile(f));
  }
});
test('warm labels, event/counter misalignment, missing cohort and nonfinite timing reject',()=>{
  for(const mutate of [f=>{f.events=f.events.replaceAll('/steady/','/warm/');f.regimes=f.regimes.replaceAll('/steady/','/warm/');},
    f=>f.regimes=f.regimes.replace('/steady/pro-trace','/steady/pro-output'),
    f=>f.events=f.events.replace('6.98675','nan'),f=>f.events=f.events.split(/\r?\n/).slice(0,3).join('\n'),
    f=>f.regimes=f.regimes.replace('\t45.7873\t','\tInfinity\t')]){
    const f=fixture();mutate(f);assert.throws(()=>verifyRocketAtmosphereProfile(f));
  }
});
test('unknown metric spelling and input budgets fail closed',()=>{
  const f=fixture();f.regimes=f.regimes.replace('GPUTrace.sm__throughput','Unknown.sm__throughput');
  assert.throws(()=>verifyRocketAtmosphereProfile(f));
  const huge=fixture();huge.events='x'.repeat(2*1024**2+1);assert.throws(()=>verifyRocketAtmosphereProfile(huge));
});
