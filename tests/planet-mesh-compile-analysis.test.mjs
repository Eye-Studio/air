import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {analyzePlanetMeshCompile as analyze} from '../tools/planet-mesh-compile-analysis.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
function fixture(ms=5903.3){
  const code='@compute @workgroup_size(1) fn main() {}';
  const source={revision:'a'.repeat(40),params:{planetMeshExclusive:true},passes:[{id:'exclusive-mesh',code,sha256:sha(code)}]};
  const bytes=Buffer.from(JSON.stringify(source));
  const report={status:'PASS',errors:[],fixtureSHA256:sha(bytes),revision:source.revision,params:source.params,
    results:[{id:'exclusive-mesh',sha256:sha(code),bytes:code.length,totalMs:ms,semanticMs:16.5}]};
  return {bytes,report};
}
test('successful over-budget compilation remains rejected; the exact 5s boundary is not rounded',()=>{
  for(const ms of [5000.0001,5903.3,525163]){const f=fixture(ms),r=analyze(f.bytes,f.report);
    assert.equal(r.pipelineValidation,'PASS');assert.equal(r.compileCost,'FAIL');assert.equal(r.status,'REJECTED_COST');}
  for(const ms of [16.5,4999,5000]){const f=fixture(ms);assert.equal(analyze(f.bytes,f.report).status,'CONTINUE_CANDIDATE');}
});
test('wrong identity, missing completion, extra rows and real/falsy errors cannot be admitted',()=>{
  for(const mutate of [r=>r.status='RUNNING',r=>r.fixtureSHA256='x',r=>r.revision='x',r=>r.params={},
    r=>r.results=[],r=>r.results.push(r.results[0]),r=>r.results[0].sha256='x',r=>r.results[0].bytes++,
    r=>r.results[0].id='other',r=>r.errors.push(null),r=>delete r.errors]){
    const f=fixture(100);mutate(f.report);assert.equal(analyze(f.bytes,f.report).status,'INVALID_EVIDENCE');
  }
});
test('NaN/Infinity/null/negative durations, time inversion and tampered fixtures reject',()=>{
  for(const ms of [NaN,Infinity,null,-1,0,1]){const f=fixture(ms);assert.equal(analyze(f.bytes,f.report).status,'INVALID_EVIDENCE');}
  const f=fixture(100);const changed=JSON.parse(f.bytes);changed.passes[0].code+='x';
  const bytes=Buffer.from(JSON.stringify(changed));f.report.fixtureSHA256=sha(bytes);
  assert.equal(analyze(bytes,f.report).status,'INVALID_EVIDENCE');
  assert.equal(analyze(Buffer.from('{broken'),f.report).status,'INVALID_EVIDENCE');
});
