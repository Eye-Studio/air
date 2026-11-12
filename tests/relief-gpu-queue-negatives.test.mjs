import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const bytes=readFileSync(new URL('../docs/evidence/relief-gpu-queue-negatives-20261112.json.gz',import.meta.url)),archive=JSON.parse(gunzipSync(bytes)),read=n=>Buffer.from(archive.files[n],'base64'),report=JSON.parse(read('report.json'));
test('five actual full-path variants retain pinned raw queue controls and ray states',()=>{
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'86376e4ee859684dc8b43669871af986d7040b3c0fe27d2a312c98d99ca7b8b2');
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.resourcesDestroyed,17);
  const expected=[[273,0,12077],[66,207,5721],[0,273,273],[0,273,819],[273,0,12069]];
  report.samples.forEach((s,i)=>{
    const b=read('actual-'+i+'.bin');let reserved=0,cleared=0,unknown=0,fault=false;const counts=[];
    for(let r=0;r<s.rounds;r++){const at=r*32;assert.equal(b.readUInt32LE(at+4),s.epoch);const count=b.readUInt32LE(at);counts.push(count);fault||=b.readUInt32LE(at+8)!==0;assert.equal(b.readUInt32LE(at+16),Math.ceil(count/64));if(i===1)assert.ok(count<=512);}
    const pending=counts.at(-1)>0;
    for(let ray=0;ray<273;ray++){
      const at=1088+ray*16,used=b.readUInt32LE(at),leaves=b.readUInt32LE(at+4),failed=b.readUInt32LE(at+8);assert.equal(b.readUInt32LE(at+12),s.epoch);assert.ok(used>=1&&used<=128);reserved+=used;
      if(!failed&&leaves>0&&!pending&&!fault){cleared++;assert.equal(used,2*leaves-1);}else unknown++;
    }
    assert.deepEqual([cleared,unknown,reserved],expected[i]);assert.equal(reserved,273+counts.reduce((a,b)=>a+b,0));assert.equal(s.evaluatedQueries,273+counts.slice(0,-1).reduce((a,b)=>a+b,0));
    assert.equal(s.pending,pending);assert.equal(s.fault,fault);
  });
});
test('round exhaustion is pending, not a completed miss; changed input is really uploaded',()=>{
  const limited=report.samples[3];assert.equal(limited.pending,true);assert.equal(limited.clear,0);assert.equal(limited.queries-limited.evaluatedQueries,546);
  const initial=read('initial-input-0.bin'),changed=read('initial-input-4.bin');assert.equal(changed.readFloatLE(8),Math.fround(initial.readFloatLE(8)+1000));
  for(let ray=1;ray<273;ray++)assert.ok(initial.subarray(ray*96,ray*96+12).equals(changed.subarray(ray*96,ray*96+12)));
  assert.equal(read('initial-control-2.bin').readUInt32LE(4),report.samples[2].epoch-1);
});
