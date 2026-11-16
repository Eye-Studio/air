import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';
import {summarizeSkyResetCost as summarizeDirectCost} from '../tools/helpers/direct-sky-reset-cost-summary.mjs';
test('actual sky owner preserves64images while retaining earlier failed cost gate',async()=>{
  const zip=await readFile(new URL('../docs/evidence/direct-sky-view-owner-cost-20261116.zip',import.meta.url));
  assert.equal(createHash('sha256').update(zip).digest('hex'),
    '63cb5bf5a985ad51f3839d73cb850444c9c04da77b1cdf75ac0a4f1447e28665');
  const files=unzipSync(zip),root='direct-sky-view-owner-cost-20261116-v2/';
  const bytes=p=>Buffer.from(files[root+p]),json=p=>JSON.parse(bytes(p));
  assert.equal(json('owner.json').passed,true);
  const report=json('probe/report.json');assert.equal(report.variant,'sky-view-owner-cost');
  assert.deepEqual(report.errors,[]);assert.equal(report.canonicalParityVerified,true);
  const records=json('probe/records.json');assert.equal(records.length,64);
  for(const mode of [0,.5,1.5,2,2.5,3,-1,-3])for(let sample=0;sample<4;sample++){
    const a=bytes(`probe/mode-${mode}-baseline-${sample}.bin`);
    assert.deepEqual(a,bytes(`probe/mode-${mode}-candidate-${sample}.bin`));
    assert.equal(a.length,320*192*8);
    for(let i=0;i<a.length;i+=2){
      const v=decodeHalf(a.readUInt16LE(i));assert.ok(Number.isFinite(v)&&v>=0);
      if(i%8===6)assert.equal(v,1);
    }
    for(const name of ['baseline','candidate']){
      const t=bytes(`probe/mode-${mode}-${name}-${sample}-timestamps.bin`);
      const ms=Number(t.readBigUInt64LE(8)-t.readBigUInt64LE(0))/1e6;
      const r=records.filter(x=>x.mode===mode&&x.name===name&&x.sample===sample);
      assert.equal(r.length,1);assert.equal(r[0].gpuMs,ms);
    }
  }
  const day=records.filter(x=>x.mode!==-3);
  assert.equal(summarizeDirectCost(day).costAccepted,true);
  assert.ok(records.filter(x=>x.mode===-3).every(x=>x.positive===0));
  const hit=bytes('probe/primary-0.bin'),a=bytes('probe/mode--1-candidate-0.bin'),b=bytes('probe/mode--3-candidate-0.bin');
  let sky=0,changed=0;
  for(let i=0;i<hit.length/16;i++)if(hit.readFloatLE(i*16+12)<0){
    sky++;if(!a.subarray(i*8,i*8+6).equals(b.subarray(i*8,i*8+6)))changed++;
  }
  assert.equal(sky,8);assert.equal(changed,8);
  const prior='direct-sky-view-owner-cost-20261116/';
  const priorOwner=JSON.parse(Buffer.from(files[prior+'owner.json']));assert.equal(priorOwner.passed,false);
  const earlier=JSON.parse(Buffer.from(files[prior+'probe/records.json']));
  const first=summarizeDirectCost(earlier);assert.equal(first.costAccepted,false);
  assert.deepEqual(first.modes.filter(x=>!x.passed).map(x=>x.mode),[1.5]);
});
