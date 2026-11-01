import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {packSolarWitness,unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';
import {buildSolarWitnessParentReplay} from '../tools/solar-witness-parent-replay.mjs';
import {buildSolarWitnessBodyReplay} from '../tools/solar-witness-body-replay.mjs';
import {buildSolarWitnessRootBracket} from '../tools/solar-witness-root-bracket.mjs';
import {buildSolarWitnessMarchTrace} from '../tools/solar-witness-march-trace.mjs';

const bytes=new Uint8Array(gunzipSync(await readFile(new URL('../docs/evidence/solar-pixel-witness-2026-11-01/capture.airsolar.gz',import.meta.url))));
test('retained failed ray uses narrow one-chain parent helper with identical input bytes and compute entry',async()=>{
  const packet=await unpackSolarWitness(bytes),r=await buildSolarWitnessParentReplay(packet);
  assert.match(r.code,/@compute @workgroup_size\(32\)\s+fn solarWitnessBodyReplayMain/);
  assert.match(r.code,/fn parentERPDirectionalTrace/);
  assert.doesNotMatch(r.code,/solarSkyBody_|blendERP/);
  assert.match(r.code,/abs\(dot\(rd, direction\)\) > 0\.05 \* rdLen/);
  assert.match(r.code,/select\(GLOBAL_RELIEF_MAX_STEPS, 1024,/);
  assert.deepEqual(r.uniforms,packet.sections.uniform);assert.deepEqual(r.terrain,packet.sections.terrain);
  assert.deepEqual(r.relief,packet.sections.relief);
  assert.deepEqual(r.directions.subarray(0,12),packet.sections['baseline-record'].subarray(224,236));
  assert.equal(r.source,new TextDecoder().decode(packet.sections['baseline-wgsl']));
});
const fallback=fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe',import.meta.url));
const validator=process.env.AIR_WGSL_VALIDATOR||(existsSync(fallback)?fallback:null);
test('actual Naga validates the derived witness entry, not just the Solar graph',{skip:!validator},async()=>{
  const r=await buildSolarWitnessParentReplay(await unpackSolarWitness(bytes));
  const run=spawnSync(validator,[],{input:r.code,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(run.error);assert.equal(run.status,0,run.stdout+run.stderr);
});
test('retained uninstrumented narrow replay completes without raising cap or changing geometry',async()=>{
  const report=JSON.parse(await readFile(new URL('../docs/evidence/solar-pixel-witness-2026-11-01/parent-narrow-report.json',import.meta.url),'utf8'));
  assert.equal(report.status,'PASS');assert.deepEqual(report.errors,[]);assert.equal(report.completionRecords,1);
  assert.equal(report.words.length,8);assert.equal(report.words[7],1150959616);
  assert.equal(new Float32Array(new Uint32Array(report.words).buffer)[4],5228.134765625);
  const rejected=JSON.parse(await readFile(new URL('../docs/evidence/solar-pixel-witness-2026-11-01/parent-entry-rejected-report.json',import.meta.url),'utf8'));
  assert.equal(rejected.status,'FAIL');assert.ok(rejected.errors.some(text=>text.includes('not entry points')));
});
test('new variant witnesses select the original chain rather than a nonexistent scoped clone',async()=>{
  const original=await unpackSolarWitness(bytes),narrow=await buildSolarWitnessParentReplay(original);
  const metadata={...original.header.metadata,variant:'parent-grazing'};
  const capture={metadata,width:original.header.width,height:original.header.height,analysis:{status:'synthetic-source-contract-only'},
    witness:{...original.header.pixel,resources:Object.fromEntries(['uniform','terrain','relief'].map(k=>[k,original.sections[k]])),
      sources:{baseline:narrow.source,candidate:narrow.derivedSource},
      arms:Object.fromEntries(['baseline','candidate'].map(k=>[k,{...original.header.arms[k],record:original.sections[k+'-record']}]))}};
  const decoded=await unpackSolarWitness(await packSolarWitness(capture));
  const body=await buildSolarWitnessBodyReplay(decoded,'candidate');
  assert.equal(body.variant,'parent-grazing');assert.equal(body.bodyFunction,'intersectGravityBody');
  const bracket=await buildSolarWitnessRootBracket(decoded,{arm:'candidate',lo:5228,hi:5300});
  const trace=await buildSolarWitnessMarchTrace(decoded,'candidate');
  for(const r of [body,bracket,trace]){
    assert.doesNotMatch(r.code,/solarSkyBody_/);assert.match(r.code,/parentERPDirectionalTrace/);
    if(validator){const run=spawnSync(validator,[],{input:r.code,encoding:'utf8',windowsHide:true,timeout:30000});
      assert.ifError(run.error);assert.equal(run.status,0,run.stdout+run.stderr);}
  }
  decoded.header.metadata.variant='unknown';
  await assert.rejects(buildSolarWitnessBodyReplay(decoded,'candidate'),/Unknown captured Solar/);
  decoded.header.metadata.variant=null;
  await assert.rejects(buildSolarWitnessBodyReplay(decoded,'candidate'),/Unknown captured Solar/);
  capture.metadata.variant='parent-grazing';
  const context={window:{}};vm.createContext(context);
  for(const file of ['wgsl-module-selector.js','ray-relief-directional.js'])
    vm.runInContext(await readFile(new URL('../shaders/webgpu/'+file,import.meta.url),'utf8'),context);
  const composed=context.window.EngineReliefDirectionalBuilder.applySpecularReliefDirectionalGraph({
    manifest:{entryPoint:'specularMain'},files:{'specular-expand.wgsl':narrow.source}},
    context.window.EngineWgslModuleSelector.functionRange).files['specular-expand.wgsl'];
  capture.witness.sources.candidate=composed;
  const mislabeled=await unpackSolarWitness(await packSolarWitness(capture));
  await assert.rejects(buildSolarWitnessBodyReplay(mislabeled,'candidate'),/policy drift: globalReliefPointLocalTrace/);
  capture.witness.sources.baseline=narrow.derivedSource;
  await assert.rejects(buildSolarWitnessBodyReplay(await unpackSolarWitness(await packSolarWitness(capture)),'baseline'),/policy drift: globalReliefTraceSample/);
});
