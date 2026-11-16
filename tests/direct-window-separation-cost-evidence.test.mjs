import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {summarizeSkyResetCost as summarizeDirectCost} from '../tools/helpers/direct-sky-reset-cost-summary.mjs';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';
test('full Direct hoist images match but mixed small timing changes do not prove acceleration',async()=>{
  const zip=await readFile(new URL('../docs/evidence/direct-window-separation-cost-20261116.zip',import.meta.url));
  assert.equal(createHash('sha256').update(zip).digest('hex'),
    '035d775436c99a05c4033a97de1e8bb1f6b26f60488df92687c6e903148574d3');
  const files=unzipSync(zip),root='direct-window-separation-cost-20261116/';
  const bytes=p=>Buffer.from(files[root+p]),json=p=>JSON.parse(bytes(p));
  assert.equal(json('owner.json').passed,true);
  const report=json('probe/report.json');assert.equal(report.variant,'window-separation-cost');
  assert.deepEqual(report.errors,[]);assert.equal(report.canonicalParityVerified,true);
  const records=json('probe/records.json');assert.equal(records.length,56);
  for(const mode of [0,.5,1.5,2,2.5,3,-1])for(let sample=0;sample<4;sample++){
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
  const summary=summarizeDirectCost(records);
  assert.equal(summary.costAccepted,true);assert.equal(summary.ordinaryAccepted,false);
  assert.ok(summary.modes.some(x=>x.candidate>x.baseline));
  assert.ok(summary.modes.some(x=>x.candidate<x.baseline));
});
