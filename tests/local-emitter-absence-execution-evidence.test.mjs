import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readLocalEmitterAbsenceExecution as verify} from '../tools/local-emitter-absence-execution-evidence.mjs';

const archive=loadRocketEvidence(new URL('../docs/evidence/local-emitter-absence-direct-execution-20261112/',import.meta.url),[]);
assert.equal(archive.manifest.sha256,'5779c25dc943012ebf32b7b1d7de7b309392afc7440fdb27216c6e2a89651c62');
const files=archive.archive.cases.absence.files;
const read=async n=>archive.blob(files[n]);
test('actual dry Direct output is exact across 27 absent-source cases, not ordinary runtime acceptance',async()=>{
  const result=await verify('',{read});
  assert.equal(result.cases,27);assert.equal(result.exact,true);assert.equal(result.defaultActivated,false);
  assert.equal(result.canonicalPipelineMs,105612.4654);assert.ok(Math.abs(result.candidatePipelineMs-22.963)<1e-8);
  assert.match(result.scope,/no full-RHI/);
});
test('changed source, full uniform, G-buffer, output, ownership and classification cannot reuse capture',async()=>{
  for(const [name,mutate]of [
    ['probe/local-emitter-absence.wgsl',b=>Buffer.concat([b,Buffer.from('\n')])],
    ['probe/execution-absent-0-2.5-uniform.bin',b=>{b.writeFloatLE(90,7*4);return b;}],
    ['probe/execution-gbuffer-0.bin',b=>{b[0]^=1;return b;}],
    ['probe/execution-absent-0-2.5-candidate.bin',b=>{b[12]^=1;return b;}],
    ['owner.json',b=>{const r=JSON.parse(b);r.deadlineExpired=true;return Buffer.from(JSON.stringify(r));}],
    ['probe/report.json',b=>{const r=JSON.parse(b);r.headlampQueryLoop=true;return Buffer.from(JSON.stringify(r));}],
  ]){
    await assert.rejects(verify('',{read:async n=>n===name?mutate(Buffer.from(await read(n))):read(n)}));
  }
});
