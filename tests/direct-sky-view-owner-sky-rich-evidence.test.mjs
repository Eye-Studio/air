import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';
test('sky-rich owner preserves16frames and actual stale/omitted controls affect every RGB channel',async()=>{
  const zip=await readFile(new URL('../docs/evidence/direct-sky-view-owner-sky-rich-20261116.zip',import.meta.url));
  assert.equal(createHash('sha256').update(zip).digest('hex'),
    '0ea1828784554e8ea285e074b73702bcb67066faa968cd9bd77e01f966fbb051');
  const files=unzipSync(zip),root='direct-sky-view-owner-sky-rich-20261116/';
  const bytes=p=>Buffer.from(files[root+p]),json=p=>JSON.parse(bytes(p));
  assert.equal(json('owner.json').passed,true);
  const report=json('probe/report.json');assert.equal(report.skyRich,true);assert.deepEqual(report.errors,[]);
  const hit=bytes('probe/primary-0.bin');assert.equal(hit.length,320*192*16);
  for(let i=0;i<320*192;i++)assert.ok(hit.readFloatLE(i*16+12)<0);
  const records=json('probe/records.json');assert.equal(records.length,16);
  for(const mode of [-1,-3]){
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
        const rows=records.filter(x=>x.mode===mode&&x.name===name&&x.sample===sample);
        assert.equal(rows.length,1);assert.equal(rows[0].gpuMs,ms);assert.ok(ms>0);times[name].push(ms);
      }
    }
    const median=name=>{const a=times[name].sort((a,b)=>a-b);return(a[1]+a[2])/2;};
    assert.ok(median('candidate')<median('baseline'));
  }
  const day=bytes('probe/mode--1-baseline-0.bin'),controls=json('probe/sky-controls.json');
  for(const name of ['stale-night','omitted-producer']){
    const b=bytes(`probe/sky-control-${name}.bin`);let mismatches=0,nonfinite=0;
    for(let i=0;i<320*192;i++)for(let c=0;c<3;c++){
      const at=i*8+c*2;if(b.readUInt16LE(at)!==day.readUInt16LE(at))mismatches++;
      if(!Number.isFinite(decodeHalf(b.readUInt16LE(at))))nonfinite++;
    }
    assert.equal(mismatches,184320);assert.equal(nonfinite,name==='omitted-producer'?184320:0);
    assert.deepEqual(controls.find(x=>x.name===name),{name,mismatches,nonfinite});
  }
});
