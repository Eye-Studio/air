import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';

test('paired emitter GPU images match serial queries but no mode improves median cost',async()=>{
  const zip=await readFile(new URL('../docs/evidence/direct-emitter-pairs-parity-20261116.zip',import.meta.url));
  assert.equal(createHash('sha256').update(zip).digest('hex'),
    'd0d532c0349883e664d5f822283e3851499fc1b2919043c4bb1a088eb38c53ef');
  const files=unzipSync(zip),root='direct-emitter-pairs-parity-20261116/';
  const bytes=path=>Buffer.from(files[root+path]);
  const json=path=>JSON.parse(bytes(path));
  assert.equal(json('owner.json').passed,true);
  const report=json('probe/report.json');
  assert.equal(report.emitterPairs,true);assert.equal(report.legacyBatchReference,true);
  assert.equal(report.canonicalParityVerified,false);assert.deepEqual(report.errors,[]);
  const records=json('probe/records.json');assert.equal(records.length,64);
  for(const mode of [0,.5,1.5,2,2.5,3,-1,-2]){
    const times={baseline:[],candidate:[]};
    for(let sample=0;sample<4;sample++){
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
        const matches=records.filter(x=>x.mode===mode&&x.name===name&&x.sample===sample);
        assert.equal(matches.length,1);assert.equal(matches[0].gpuMs,ms);assert.ok(ms>0);
        times[name].push(ms);
      }
    }
    const median=name=>{const a=times[name].sort((a,b)=>a-b);return(a[1]+a[2])/2;};
    assert.ok(median('candidate')>median('baseline'));
  }
  assert.equal(json('probe/emitter-batch-witness.json').bytesPerPixel,480);
  assert.ok(json('probe/emitter-batch-witness.json').lineWitnessChannels>100);
  assert.ok(json('probe/local-light-witness.json').headlampWitnessChannels>100);
});
