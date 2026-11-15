import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildAdaptiveReliefFieldFixture,checkAdaptiveReliefField} from '../tools/helpers/adaptive-relief-field-fixture.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const zip=readFileSync(new URL('../docs/evidence/adaptive-relief-field-20261115.zip',import.meta.url));
assert.equal(sha(zip),'29b9839b5cb019a1a12031550436fb93044eccb74df4defe0bd5b5c8c89ff2ad');
const files=unzipSync(zip),read=name=>Buffer.from(files[name]),fixture=await buildAdaptiveReliefFieldFixture();
const report=JSON.parse(read('probe/report.json'));
test('actual adaptive field archive preserves exact executed source and every input point',()=>{
  assert.equal(zip.length,3890535);const owner=JSON.parse(read('owner.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);assert.equal(owner.killError,null);
  assert.deepEqual(report.errors,[]);assert.equal(report.replacementAccepted,false);
  assert.equal(read('probe/source.wgsl').toString(),fixture.source);assert.equal(read('probe/mutant.wgsl').toString(),fixture.mutant);
  assert.ok(read('probe/uniforms.bin').equals(fixture.uniforms));
  assert.ok(read('probe/points.bin').equals(Buffer.from(fixture.points.buffer)));
  assert.equal(sha(fixture.field),'77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945');
  assert.deepEqual(JSON.parse(read('probe/metadata.json')),fixture.metadata);assert.equal(fixture.count,152766);
});
test('all raw GPU field residuals/signs and the output-bias control replay independently',()=>{
  for(const name of ['actual','biased-output-control'])assert.deepEqual(checkAdaptiveReliefField(fixture,read('probe/'+name+'.bin')),report.planes[name]);
  const r=report.planes.actual;assert.equal(r.sampledFieldAccepted,true);assert.equal(r.below,50922);assert.equal(r.above,50922);
  assert.ok(r.maxCpuGpuDifference<.0003);assert.equal(r.maxOnMeshField,.04473876953125);
  assert.equal(report.planes['biased-output-control'].sampledFieldAccepted,false);
});
test('NaN, overwritten tail, over-target surface and forged summaries cannot pass',()=>{
  const actual=read('probe/actual.bin'),nan=Buffer.from(actual);nan.writeFloatLE(NaN,0);
  assert.throws(()=>checkAdaptiveReliefField(fixture,nan));
  const tail=Buffer.from(actual);tail.writeUInt32LE(0,fixture.count*16);assert.throws(()=>checkAdaptiveReliefField(fixture,tail));
  const shifted=Buffer.from(actual);shifted.writeFloatLE(.06,16);
  assert.equal(checkAdaptiveReliefField(fixture,shifted).sampledFieldAccepted,false);
  assert.throws(()=>assert.deepEqual(checkAdaptiveReliefField(fixture,actual),{...report.planes.actual,maxOnMeshField:0}));
});
const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('both actual field/control GPU modules validate in native Naga',{skip:!existsSync(validator)},()=>{
  for(const name of ['source','mutant']){
    const result=spawnSync(validator,[],{input:read('probe/'+name+'.wgsl'),encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(result.error);assert.equal(result.status,0,result.stderr||result.stdout);
  }
});
