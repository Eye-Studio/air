import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyLocalEmitterOutputs} from '../tools/local-emitter-output-evidence.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
function dry(){
  const e=loadRocketEvidence(new URL('../docs/evidence/local-emitter-execution-20261111/',import.meta.url),[
    ['../local-emitter-compile-20261111/capture.json.gz','b30d4b32a9053311c0f7d8048e3f255300ee457364c6f2fc9ada6fb27a91e8c0'],
  ]),record=e.archive.cases.execution,read=name=>e.blob(record.files['probe/'+name]),json=name=>JSON.parse(read(name));
  const report=json('execution-report.json'),outputs={};
  for(const row of report.cases)outputs[row.name]=Object.fromEntries(['canonical','candidate'].map(role=>[role,Buffer.from(read('execution-'+row.name+'-'+role+'.bin'))]));
  return {manifest:json('candidate-manifest.json'),seed:read('execution-seed.f32.bin'),report,outputs};
}
test('independent kernel verifier accepts retained dry witness, not forged acceptance',()=>{
  assert.equal(verifyLocalEmitterOutputs(dry()).positiveLightAndShadow,true);
  const changed=dry();changed.outputs.ambient.candidate[12]^=1;
  assert.throws(()=>verifyLocalEmitterOutputs(changed),/Complete scratch/);
  const rewritten=dry();for(const role of ['canonical','candidate'])rewritten.outputs.ambient[role][12]^=1;
  rewritten.report.cases[0].canonicalSha256=sha(rewritten.outputs.ambient.canonical);
  assert.throws(()=>verifyLocalEmitterOutputs(rewritten),/Unwritten byte/);
  const black=dry();for(const row of black.report.cases){
    for(const role of ['canonical','candidate'])black.outputs[row.name][role].fill(0);
    row.canonicalSha256=sha(black.outputs[row.name].canonical);row.firstColor=[0,0,0];
  }
  assert.throws(()=>verifyLocalEmitterOutputs(black));
});

test('wet deadline remains failed with no fabricated execution or line completion',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/local-emitter-wet-timeout-20261111/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'3209c209a5d4acb04360c426743d0c220386f5f2baf0c5e2a7ccbc1e94a767ef');
  const record=e.archive.cases['wet-timeout'];for(const ref of [...Object.values(record.files),...Object.values(record.sources)])e.blob(ref);
  const json=name=>JSON.parse(e.blob(record.files[name]));
  const owner=json('owner.json');assert.equal(owner.passed,false);assert.equal(owner.deadlineExpired,true);
  assert.equal(owner.signal,'SIGKILL');assert.equal(owner.killError,null);
  assert.equal(json('probe/canonical-timing.json').sha256,'93ef9d0c164349aeb540c1469d7d24631c0b4853701e8ab94b4b8db2c79844b1');
  assert.ok(json('probe/canonical-timing.json').pipelineMs>400000);
  assert.equal(json('probe/parameters.json').primaryWater,true);
  assert.equal(record.files['probe/specular-line-lighting.wgsl-timing.json'],undefined);
  assert.equal(record.files['probe/execution-report.json'],undefined);
  assert.equal(record.files['probe/execution-seed.f32.bin'],undefined);
});
