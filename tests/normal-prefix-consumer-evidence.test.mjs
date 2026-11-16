import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {summarizeNormalPrefixConsumerCost} from '../tools/helpers/normal-prefix-consumer-summary.mjs';

const archive=readFileSync(new URL('../docs/evidence/normal-prefix-consumer-20261116.zip',import.meta.url));
assert.equal(createHash('sha256').update(archive).digest('hex'),'6e0e933bf7eba876b4545c43549189d07803d5a41b604557ddc2e2ff02fa7367');
const files=unzipSync(archive);
const read=name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
const json=name=>JSON.parse(read(name));
const report=json('report.json');

test('all raw timestamp pairs independently reproduce the rejected aggregate cost',()=>{
  const records=json('records.json');
  for(const r of records){
    const ticks=read(`${r.name}-${r.sample}-ticks.bin`);
    assert.equal(ticks.length,16);
    assert.equal(Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6,r.gpuMs);
    assert.deepEqual(read(`${r.name}-${r.sample}.bin`),read(`${r.name}-initial.bin`));
  }
  assert.deepEqual(summarizeNormalPrefixConsumerCost(records),report.cost);
  assert.equal(report.cost.costGatePassed,false);
  assert.equal(report.cost.ratios.steadyMedian,1.125);
});

test('all roots remain pending; fallback controls preserve original full state',()=>{
  const baseline=read('baseline-initial.bin'),candidate=read('candidate-initial.bin');
  for(let i=0;i<19;i++){
    const at=i*112;
    for(const b of [baseline,candidate]){
      assert.equal(b.readUInt32LE(at+80),0);
      assert.equal(b.readFloatLE(at+72),-1);
    }
    assert.equal(candidate.readUInt32LE(at+96),1);
    assert.equal(baseline.readUInt32LE(at+72),read('original-root.bin').readUInt32LE(at+72));
    for(const c of report.controls){
      const b=read(`control-${c.name}.bin`);
      assert.equal(b.readUInt32LE(at+96),0);
      assert.deepEqual(b.subarray(at,at+96),baseline.subarray(at,at+96));
    }
  }
  assert.equal(report.controls.length,5);
  assert.deepEqual(report.errors,[]);
  assert.equal(json('owner.json').code,0);
  for(const key of ['fieldAccepted','clearanceCertified','qualityAccepted','fpsAccepted','activation'])assert.equal(report[key],false);
});
