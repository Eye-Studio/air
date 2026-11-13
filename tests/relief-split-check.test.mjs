import test from 'node:test';
import assert from 'node:assert/strict';
import {checkReliefSplit,checkReliefSplitSamples} from '../tools/relief-split-check.mjs';

const rows = [
  [1,[4,19,2,0]], [2,[4,31,3,0]],
  [0,[4,17,0,0]], [0,[4,19,0,0]], [0,[4,23,0,0]], [0,[4,31,0,0]], [0,[4,31,3,0]],
];

test('changed-bound checker verifies every scalar channel and rejects state or enclosure corruption',()=>{
 const work=Buffer.alloc(96),reference=Buffer.alloc(240);
 for(let k=0;k<8;k++){work.writeFloatLE(-1,k*8);work.writeFloatLE(1,k*8+4);}
 work.writeUInt32LE(2,64);[4,31,3,0].forEach((v,k)=>work.writeUInt32LE(v,80+k*4));
 assert.deepEqual(checkReliefSplitSamples(work,reference),{contexts:1,bounded:1,unknown:0,enclosed:40});
 for(let sample=0;sample<5;sample++)for(let channel=0;channel<8;channel++){
  const bad=Buffer.from(reference);bad.writeFloatLE(2,80+sample*32+channel*4);
  assert.throws(()=>checkReliefSplitSamples(work,bad),/Sample enclosure/);
 }
 const bad=Buffer.from(work);bad.writeUInt32LE(1,92);assert.throws(()=>checkReliefSplitSamples(bad,reference));
});
function fixture(entries = rows) {
  const work = Buffer.alloc(entries.length * 96), reference = Buffer.alloc(entries.length * 240, 0xa5);
  entries.forEach(([policy,state],i) => {
    for (let j = 0; j < 64; j++) reference[i*240+j] = (i*37+j*13)&255;
    reference.writeUInt32LE(policy,i*240+64);
    reference.fill(0,i*240+68,i*240+80);
    reference.copy(work,i*96,i*240,i*240+80);
    state.forEach((value,j) => work.writeUInt32LE(value,i*96+80+j*4));
  });
  return {work,reference};
}

test('all completed opaque, polynomial and five UNKNOWN routes have exact counts',()=>{
  const {work,reference}=fixture(),before=Buffer.from(work),oldReference=Buffer.from(reference);
  assert.deepEqual(checkReliefSplit(work,reference),{contexts:7,opaque:1,poly:1,unknown:5,
    stageMaskCounts:{17:1,19:2,23:1,31:3}});
  assert.ok(work.equals(before));assert.ok(reference.equals(oldReference));
  const one=fixture([rows[0]]);assert.equal(checkReliefSplit(one.work,one.reference).contexts,1);
});

test('every bound byte including all policy lanes is compared exactly',()=>{
  for(let byte=0;byte<80;byte++) {
    const {work,reference}=fixture();work[96+byte]^=1;
    assert.throws(()=>checkReliefSplit(work,reference),/bound bytes.*context 1/);
  }
  const {work,reference}=fixture();
  reference.writeUInt32LE(0x80000000,0);work.writeUInt32LE(0,0);
  assert.throws(()=>checkReliefSplit(work,reference),/bound bytes/,'Signed zero cannot compare numerically equal');
});

test('wrong completion/prior status/reserved lanes and skipped or extra stages reject',()=>{
  for(const [policy,allowed]of rows) {
    for(let lane=0;lane<4;lane++) {
      const {work,reference}=fixture([[policy,allowed]]);
      work.writeUInt32LE((allowed[lane]^0x80000000)>>>0,80+lane*4);
      assert.throws(()=>checkReliefSplit(work,reference),/Invalid split state/);
    }
  }
  for(const entry of [[1,[4,17,2,0]],[1,[4,31,2,0]],[1,[4,19,3,0]],
    [2,[4,23,3,0]],[2,[4,31,2,0]],[0,[4,15,0,0]],[0,[4,31,2,0]],
    [0,[3,31,3,0]],[0,[4,31,3,1]]]) {
    const {work,reference}=fixture([entry]);assert.throws(()=>checkReliefSplit(work,reference),/Invalid split state/);
  }
  const {work,reference}=fixture([[3,[4,31,3,0]]]);
  assert.throws(()=>checkReliefSplit(work,reference),/Invalid split policy/);
});

test('truncated, padded, empty, count-mismatched and non-buffer inputs reject',()=>{
  const {work,reference}=fixture();
  for(const [a,b]of [[work.subarray(1),reference],[Buffer.concat([work,Buffer.alloc(1)]),reference],
    [work,reference.subarray(0,-1)],[work,Buffer.concat([reference,Buffer.alloc(1)])],
    [work.subarray(96),reference],[work,reference.subarray(240)],[Buffer.alloc(0),Buffer.alloc(0)],
    [new Uint8Array(work),reference],[work,null]])assert.throws(()=>checkReliefSplit(a,b));
});

test('reference scalar sample tails are outside the exact bound/state comparison contract',()=>{
  const {work,reference}=fixture();
  for(let i=0;i<rows.length;i++)reference.fill(0xff,i*240+80,(i+1)*240);
  assert.equal(checkReliefSplit(work,reference).contexts,rows.length);
});
