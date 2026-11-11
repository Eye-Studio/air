import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyLocalShadowRhi} from '../tools/local-shadow-method-rhi-evidence.mjs';
test('packed view keeps exact full-mesh images and binding bytes but retains failed cost gate',async()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/character-packed-read-20261111/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'e6764e793fea9d09dd58664565b701ccec2087439d6c0cb550e38ff164b09d97');
  const files=e.archive.cases.rhi.files,read=async name=>{assert.ok(files[name],name);return e.blob(files[name]);};
  const r=await verifyLocalShadowRhi(read);assert.equal(r.packedCharacterRead,true);assert.equal(r.sameRhi,true);
  assert.equal(r.imagesExact,true);assert.equal(r.resourcesReleased,117);assert.equal(r.performanceAccepted,false);
  assert.deepEqual(r.states.filter(s=>s.medianRatio>1.05||s.p95Ratio>1.05).map(s=>[s.mode,s.pose]),[[2.5,1]]);
  assert.equal(r.states[7].p95Ratio,1.0892857142857142);
  const admission=JSON.parse(await read('probe/packed-character-admission.json'));
  assert.deepEqual(admission,{binding:7,storageBytes:17302272,offset:0,distinctBuffers:1});
  const gpuBuilder=await read('probe/source-character-shadow-packed-read.mjs');
  assert.ok(gpuBuilder.equals(await read('naga/character-shadow-packed-read.mjs')));
  const matrix=JSON.parse(await read('naga/report.json'));assert.equal(matrix.records.length,20);assert.equal(matrix.packedStorageBytes,128);
  for(const row of matrix.records){
    const code=await read('naga/'+row.name+'.wgsl'),log=JSON.parse(await read('naga/'+row.name+'.log'));
    assert.equal(createHash('sha256').update(code).digest('hex'),row.sha256);assert.equal(row.passed,true);
    assert.equal(log.status,0);assert.equal(log.error,null);assert.match(log.stdout,/PASS Naga/);
    assert.match(code.toString(),/characterShadowWords4: array<vec4f>/);
  }
});
