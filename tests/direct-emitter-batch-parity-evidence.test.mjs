import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';

test('real emitter batching matches serial query graph but fails warm cost acceptance',async()=>{
  const zip=await readFile(new URL('../docs/evidence/direct-emitter-batch-parity-20261116.zip',import.meta.url));
  assert.equal(createHash('sha256').update(zip).digest('hex'),
    '6ef7b64e59674953a634a7c7cfd6129b6222d4b04aca58684af81319566f9f5d');
  const files=unzipSync(zip),root='direct-emitter-batch-parity-20261116/';
  const bytes=path=>Buffer.from(files[root+path]);
  const json=path=>JSON.parse(bytes(path));
  assert.equal(json('owner.json').passed,true);
  const report=json('probe/report.json');
  assert.equal(report.legacyBatchReference,true);
  assert.equal(report.canonicalParityVerified,false);
  assert.deepEqual(report.errors,[]);
  const records=json('probe/records.json');assert.equal(records.length,64);
  let failedModes=0;
  for(const mode of [0,.5,1.5,2,2.5,3,-1,-2]){
    const timings={baseline:[],candidate:[]};
    for(let sample=0;sample<4;sample++){
      const a=bytes(`probe/mode-${mode}-baseline-${sample}.bin`);
      const b=bytes(`probe/mode-${mode}-candidate-${sample}.bin`);
      assert.deepEqual(a,b);assert.equal(a.length,320*192*8);
      for(let i=0;i<a.length;i+=2){
        const value=decodeHalf(a.readUInt16LE(i));assert.ok(Number.isFinite(value)&&value>=0);
        if(i%8===6)assert.equal(value,1);
      }
      for(const name of ['baseline','candidate']){
        const t=bytes(`probe/mode-${mode}-${name}-${sample}-timestamps.bin`);
        const ms=Number(t.readBigUInt64LE(8)-t.readBigUInt64LE(0))/1e6;
        const r=records.filter(x=>x.mode===mode&&x.name===name&&x.sample===sample);
        assert.equal(r.length,1);assert.equal(r[0].gpuMs,ms);assert.ok(ms>0);
        timings[name].push(ms);
      }
    }
    const median=name=>{const a=timings[name].sort((a,b)=>a-b);return(a[1]+a[2])/2;};
    if(median('candidate')>median('baseline')*1.10+.15)failedModes++;
  }
  assert.equal(failedModes,7);
  assert.ok(json('probe/emitter-batch-witness.json').lineWitnessChannels>100);
  assert.ok(json('probe/local-light-witness.json').headlampWitnessChannels>100);
});
