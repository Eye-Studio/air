import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzePointRootQualification as analyze} from '../tools/point-root-qualification-fixture.mjs';
import {hash} from '../tools/planet-mesh-seed-fixture.mjs';
function sample(){
  const packet=new Float32Array(52);packet[15]=16;
  const f=packet.subarray(20);f[3]=6371000;f.set([1,0,0,65],4);f.set([0,1,0,65],8);f.set([0,0,1,2],12);
  f.set([32,32,100,-100],16);f.set([0,1],20);f.set([1,3855],28);
  const fixture={schema:1,source:{kind:'unit-synthetic'},shaderSha256:'a'.repeat(64),cases:[{name:'near',count:1,
    witnesses:[{seed:10,direction:[0,0,-1],bracket:[5,15],inspection:{status:'continuous-model-candidate',distance:10}}]}]};
  const expected={fixture,buffers:[{packet:new Uint8Array(packet.buffer)}],rasterReportSha256:'b'.repeat(64)};
  const report={schema:1,status:'GPU_COMPLETE',phase:'complete',errors:[],source:fixture.source,shaderSha256:fixture.shaderSha256,
    fixtureSha256:hash(JSON.stringify(fixture,null,2)),pipelineCreationMs:1,cases:[{name:'near',count:1,omittedWords:12,
      values:[10,0,32,32,5,-5,10,0,1234567,0,10,1]}]};
  return {expected,report};
}
test('root diagnostic is only observed metrics, and preserves canonical/refined differences',()=>{
  const {expected,report}=sample();report.cases[0].values[0]=9.95;
  const result=analyze(report,expected);assert.equal(result.status,'OBSERVED');
  assert.equal(result.results[0].candidateCount,1);assert.ok(result.results[0].maxCanonicalRefinementDifference>.049);
  assert.match(result.scope,/No continuous GPU-f32/);
  const executed=structuredClone(expected.fixture);executed.cases[0].witnesses[0].inspection.rateUpper=-.5;
  const old={...report,fixtureSha256:hash(JSON.stringify(executed,null,2))};
  assert.equal(analyze(old,expected,executed).status,'OBSERVED','CPU-only metadata may be reanalyzed, not GPU inputs');
});
test('missing markers, omission controls, execution inputs and source identity fail closed',()=>{
  const {expected,report}=sample();
  for(const mutate of [r=>delete r.errors,r=>r.errors.push('error'),r=>r.status='RUNNING',r=>r.source={},
    r=>r.fixtureSha256='bad',r=>r.shaderSha256='bad',r=>r.pipelineCreationMs=NaN,r=>r.cases.pop(),
    r=>r.cases[0].count=2,r=>r.cases[0].omittedWords=0,r=>r.cases[0].values[8]=0,r=>r.cases[0].values[9]=1,
    r=>r.cases[0].values[10]=11,r=>r.cases[0].values[11]=0,r=>r.cases[0].values[1]=NaN,
    r=>r.cases[0].values.pop()]){
    const changed=structuredClone(report);mutate(changed);assert.throws(()=>analyze(changed,expected));
  }
  const executed=structuredClone(expected.fixture);executed.cases[0].witnesses[0].seed=9;
  assert.throws(()=>analyze(report,expected,executed),/input mismatch/);
});
test('invalid observed brackets and canonical misses are visible, never converted to a PASS',()=>{
  const {expected,report}=sample();report.cases[0].values[0]=-1;report.cases[0].values[4]=-5;
  const result=analyze(report,expected);assert.equal(result.status,'OBSERVED');
  assert.equal(result.results[0].canonicalMisses,1);assert.equal(result.results[0].signFailures,1);
});
