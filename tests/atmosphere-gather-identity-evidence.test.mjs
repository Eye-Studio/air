import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const root=new URL('../docs/evidence/atmosphere-gather-identity-20261112/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
test('actual GPU preserves repeated pixel ordinals through overflow and advances epoch',()=>{
  const report=JSON.parse(read('report.json')),owner=JSON.parse(read('owner.json'));
  assert.equal(owner.passed,true);assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  const first=read('gather-control.bin'),next=read('gather-identity.bin');
  assert.equal(first.length,16+17*64);assert.equal(next.length,first.length);
  assert.deepEqual([0,4,8].map(offset=>first.readUInt32LE(offset)),[265,248,7]);
  assert.deepEqual([0,4,8,12].map(offset=>next.readUInt32LE(offset)),[25,8,8,25]);
  for(let slot=0;slot<17;slot++){
    const at=16+slot*64;
    assert.equal(next.readUInt32LE(at+32),42);assert.equal(next.readUInt32LE(at+36),7);
    assert.equal(next.readUInt32LE(at+40),slot%12);assert.equal(next.readUInt32LE(at+44),0x41514752);
    assert.equal(next.readUInt32LE(at+48),slot);assert.equal(next.readUInt32LE(at+52),8);
    assert.equal(next.readFloatLE(at),slot);
    assert.equal(first.readUInt32LE(at+52),7);
  }
});
