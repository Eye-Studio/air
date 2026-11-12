import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readHeadlampQueryLoopEvidence as verify} from '../tools/headlamp-query-loop-evidence.mjs';
import {buildHeadlampQueryLoopSource} from '../shaders/webgpu/headlamp-query-loop-source.mjs';
import {localEmitterExecutionCases} from '../tools/helpers/local-emitter-execution.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archived=loadRocketEvidence(new URL('../docs/evidence/local-visibility-loop-direct-20261112/',import.meta.url),[]);
const files=archived.archive.cases.loop.files;
const get=n=>archived.blob(files[n]);
const ctx={window:{}};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),ctx);

// Mock boundary matrix reuses authenticated historical method-3 output bytes.
// This tests the reader, not actual headlamp boundary GPU equivalence.
function fixture(complete=false){
  const map=new Map(Object.entries(files).map(([n,r])=>[n,archived.blob(r)]));
  const put=(n,v)=>map.set(n,Buffer.isBuffer(v)?v:Buffer.from(typeof v==='string'?v:JSON.stringify(v)));
  const selector=ctx.window.EngineWgslModuleSelector,source=get('probe/canonical.wgsl').toString();
  const candidate=selector.selectStageModuleSource(buildHeadlampQueryLoopSource(source,selector.functionRange),'directMain');
  put('probe/headlamp-query-loop.wgsl',candidate);
  const old=JSON.parse(get('probe/execution-report.json')),rows=localEmitterExecutionCases({headlampBoundaries:true});
  if(!complete)rows.splice(-2);
  const execution={...old,cases:[]};
  for(const[name,lamp,lines,spheres,method,shadows]of rows){
    const base=name.startsWith('headlamp-method-')?'headlamp-'+(spheres?'blocked':'clear'):name;
    const raw=get('probe/execution-'+base+'-canonical.bin');
    for(const role of ['canonical','candidate'])put('probe/execution-'+name+'-'+role+'.bin',raw);
    const u=Buffer.from(get('probe/execution-'+base+'-uniform.bin'));
    for(const[index,value]of [[13,shadows],[14,method],[27,spheres],[35,lamp],[90,lines]])u.writeFloatLE(value,index*4);
    put('probe/execution-'+name+'-uniform.bin',u);
    execution.cases.push({name,exact:true,canonicalSha256:sha(raw),firstColor:[0,4,8].map(o=>raw.readFloatLE(o))});
  }
  const report=JSON.parse(get('probe/report.json'));
  delete report.visibilityLoop;report.headlampQueryLoop=true;report.execution=execution;
  report.records[1]={label:'headlamp-query-loop',sha256:sha(candidate),bytes:Buffer.byteLength(candidate),moduleMs:1,pipelineMs:report.records[0].pipelineMs*1.05};
  report.candidateTotalMs=1+report.records[1].pipelineMs;
  put('probe/headlamp-query-loop-timing.json',report.records[1]);put('probe/headlamp-query-loop-diagnostics.json',[]);
  put('probe/report.json',report);put('probe/execution-report.json',execution);
  return {map,put,run:()=>verify('',{read:async n=>{assert.ok(map.has(n),'Missing '+n);return map.get(n);}})};
}

test('legacy 26 and complete 28 matrices are distinct observations, never activation',async()=>{
  for(const complete of [false,true]){
    const result=await fixture(complete).run();
    assert.equal(result.cases,complete?28:26);assert.equal(result.coverageComplete,complete);
    assert.equal(result.exact,true);assert.equal(result.observationOnly,true);
    assert.equal(result.speedup,false);assert.equal(result.materialCompileGain,false);
    assert.equal(result.defaultActivated,false);assert.equal(result.pipelineRatio,1.05);
  }
});

test('source/output/uniform corruption, activation, incomplete rows and timing mismatch reject',async()=>{
  for(const mutate of [
    f=>f.put('probe/headlamp-query-loop.wgsl',f.map.get('probe/headlamp-query-loop.wgsl').toString()+'\n'),
    f=>{const n='probe/execution-headlamp-method-2.5-0-candidate.bin',b=Buffer.from(f.map.get(n));b[20]^=1;f.put(n,b);},
    f=>{const n='probe/execution-headlamp-method-2.5-0-uniform.bin',b=Buffer.from(f.map.get(n));b.writeFloatLE(3,56);f.put(n,b);},
    f=>{const n='probe/report.json',r=JSON.parse(f.map.get(n));r.defaultActivated=true;f.put(n,r);},
    f=>{const n='probe/execution-report.json',r=JSON.parse(f.map.get(n));r.cases.pop();f.put(n,r);},
    f=>{const n='probe/headlamp-query-loop-timing.json',r=JSON.parse(f.map.get(n));r.pipelineMs++;f.put(n,r);},
    f=>{const r=JSON.parse(f.map.get('owner.json'));r.deadlineExpired=true;f.put('owner.json',r);},
  ]){const f=fixture();mutate(f);await assert.rejects(f.run());}
});

test('matching repinned outputs cannot erase one boundary shadow or hide nonfinite data',async()=>{
  for(const nonfinite of [false,true]){
    const f=fixture(true),name='headlamp-method-2.499999761581421-1';
    const raw=Buffer.from(f.map.get('probe/execution-headlamp-method-2.499999761581421-0-canonical.bin'));
    if(nonfinite)raw.writeFloatLE(NaN,0);
    for(const role of ['canonical','candidate'])f.put('probe/execution-'+name+'-'+role+'.bin',raw);
    const e=JSON.parse(f.map.get('probe/execution-report.json')),r=JSON.parse(f.map.get('probe/report.json'));
    const c=e.cases.find(c=>c.name===name);c.canonicalSha256=sha(raw);c.firstColor=[0,4,8].map(o=>raw.readFloatLE(o));
    r.execution=e;f.put('probe/report.json',r);f.put('probe/execution-report.json',e);
    await assert.rejects(f.run());
  }
});

test('retained actual Direct capture remains incomplete and has no compile gain',async()=>{
  const actual=loadRocketEvidence(new URL('../docs/evidence/headlamp-query-loop-direct-20261112/',import.meta.url),[]);
  assert.equal(actual.manifest.sha256,'9fe8f7074d540d77f2a073d920de382e1cd36a59be25d7278195881eeb0908f7');
  const result=await verify('',{read:async n=>actual.blob(actual.archive.cases.headlamp.files[n])});
  assert.equal(result.cases,26);assert.equal(result.coverageComplete,false);assert.equal(result.speedup,false);
  assert.equal(result.exact,true);assert.ok(Math.abs(result.pipelineRatio-1.0497594101293946)<1e-12);
});
