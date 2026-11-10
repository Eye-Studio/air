import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {assertRegionalReliefPacket} from '../tools/research/regional-relief-source.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=await readFile(new URL('../docs/evidence/default-regional-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'74ddb8c7a0da39ad1db0d732ec784c3437a557fbd3fd26310eb7c08e86c5bc4f');
const blobs=unzipSync(archive),index=JSON.parse(Buffer.from(blobs['index.json']));
const get=name=>{
  const pin=index.entries[name];assert.ok(pin,name);const bytes=Buffer.from(blobs['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;
};
test('regional full graph retains all complete frames and real shader compilation timings',()=>{
  const owner=JSON.parse(get('owner.json')),report=JSON.parse(get('probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.equal(report.variant,'default-regional-cost');assert.deepEqual(report.errors,[]);
  const raw=get('probe/scene-18.bin'),packet=new Float32Array(raw.buffer,raw.byteOffset,raw.byteLength/4);
  assert.equal(assertRegionalReliefPacket(packet).hasFine,true);
  for(const mode of [0,2,3,-1])for(const name of ['baseline','candidate'])for(let sample=0;sample<4;sample++){
    assert.deepEqual(get(`probe/mode-${mode}-${name}-${sample}.bin`),get(`probe/mode-${mode}-baseline-0.bin`));
    const tick=get(`probe/mode-${mode}-${name}-${sample}-timestamps.bin`);
    const rows=report.records.filter(r=>r.mode===mode&&r.name===name&&r.sample===sample);assert.equal(rows.length,1);
    assert.equal(rows[0].gpuMs,Number(tick.readBigUInt64LE(8)-tick.readBigUInt64LE(0))/1e6);
  }
  for(const id of ['directPrepare','directLighting','directSolarVisibility','directSolarLighting']){
    const a=report.compiles.find(r=>r.label==='baseline-'+id),b=report.compiles.find(r=>r.label==='candidate-'+id);
    assert.ok(a.ms>0&&b.ms>0&&b.ms<a.ms);assert.notEqual(b.cached,true);
  }
});
test('actual fine height witnesses reject the faster overview-only non-equivalent source',()=>{
  const owner=JSON.parse(get('fine/owner.json')),report=JSON.parse(get('fine/probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.deepEqual(get('fine/probe/relief.bin'),get('probe/scene-18.bin'));
  const a=get('fine/probe/baseline.bin'),b=get('fine/probe/regional.bin'),bad=get('fine/probe/rejectedOverview.bin');
  assert.equal(a.length,169*16);assert.deepEqual(a,b);let fine=0;
  for(let i=0;i<169;i++){
    assert.equal(b.readFloatLE(i*16),1);assert.equal(bad.readFloatLE(i*16),0);
    if(b.readFloatLE(i*16+8)>.1&&Math.abs(b.readFloatLE(i*16+4)-b.readFloatLE(i*16+12))>.01)fine++;
  }
  assert.equal(fine,49);assert.equal(report.fineWitnesses,fine);assert.equal(report.rejectionWitnesses,49);
});
