import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {checkCoverRefinement} from '../tools/relief-cover-refine-gpu.mjs';
const coverArchive=loadRocketEvidence(new URL('../docs/evidence/relief-field-cover-20261112/',import.meta.url),[]);
const exactArchive=loadRocketEvidence(new URL('../docs/evidence/relief-field-gpu-20261112/',import.meta.url),[]);
const cover=coverArchive.blob(coverArchive.archive.cases.field.files['probe/actual.bin']);
const exact=exactArchive.blob(exactArchive.archive.cases.field.files['probe/actual.bin']);
function split(reference){
  const bytes=Buffer.alloc(reference.length/240*96);
  for(let i=0;i<reference.length/240;i++){
    reference.copy(bytes,i*96,i*240,i*240+80);
    const policy=reference.readUInt32LE(i*240+64);
    const state=policy===1?[4,19,2,0]:policy===2?[4,31,3,0]:[4,17,0,0];
    state.forEach((v,k)=>bytes.writeUInt32LE(v,i*96+80+k*4));
  }
  return bytes;
}
function fixture(){
  const coarse=split(cover),merged=Buffer.from(coarse),fullExact=split(exact),selected=[],skipped=[];
  for(let i=0;i<coarse.length/96;i++){
    const at=i*96,policy=coarse.readUInt32LE(at+64),lo=coarse.readFloatLE(at),hi=coarse.readFloatLE(at+4);
    if(policy===0||!(lo>0||hi<0)){selected.push(i);fullExact.copy(merged,at,at,at+96);}
    else skipped.push(i);
  }
  assert.ok(selected.length&&skipped.length);return {coarse,merged,selected,skipped};
}

test('valid immutable cover/exact merge accepts archived numeric rows and honest counts',()=>{
  const f=fixture(),before=Buffer.from(f.coarse),result=checkCoverRefinement(f.coarse,f.merged,cover,exact);
  assert.equal(result.refined,819);assert.equal(result.skipped,1642);
  assert.equal(result.positive,1912);assert.equal(result.negative,3);assert.equal(result.straddling,0);assert.equal(result.unknown,546);
  assert.ok(f.coarse.equals(before));assert.equal(result.refined+result.skipped,2461);
});

test('selected 80-byte results and skipped full 96-byte records must remain exact',()=>{
  const f=fixture();
  for(const offset of [0,4,16,64,76]){
    const bytes=Buffer.from(f.merged);bytes[f.selected[0]*96+offset]^=1;
    assert.throws(()=>checkCoverRefinement(f.coarse,bytes,cover,exact));
  }
  for(const offset of [0,64,80,84,88,92]){
    const bytes=Buffer.from(f.merged);bytes[f.skipped[0]*96+offset]^=1;
    assert.throws(()=>checkCoverRefinement(f.coarse,bytes,cover,exact));
  }
});

test('count mismatches, tails and invalid policies reject',()=>{
  const f=fixture();
  for(const bytes of [f.merged.subarray(0,-96),f.merged.subarray(0,-1),Buffer.concat([f.merged,Buffer.alloc(96)])])
    assert.throws(()=>checkCoverRefinement(f.coarse,bytes,cover,exact));
  assert.throws(()=>checkCoverRefinement(f.coarse, f.merged,cover.subarray(0,-240),exact));
  assert.throws(()=>checkCoverRefinement(f.coarse,f.merged,cover,Buffer.alloc(0)));
  for(const target of ['coarse','merged']){
    const coarse=Buffer.from(f.coarse),merged=Buffer.from(f.merged);
    (target==='coarse'?coarse:merged).writeUInt32LE(3,64);
    assert.throws(()=>checkCoverRefinement(coarse,merged,cover,exact));
  }
});

test('unrefined straddle and fabricated completion cannot pass as a correct exact merge',()=>{
  const f=fixture(),straddle=f.selected.find(i=>f.coarse.readUInt32LE(i*96+64)===2);assert.notEqual(straddle,undefined);
  const bytes=Buffer.from(f.merged);f.coarse.copy(bytes,straddle*96,straddle*96,straddle*96+96);
  assert.throws(()=>checkCoverRefinement(f.coarse,bytes,cover,exact));
  const state=Buffer.from(f.merged);state.writeUInt32LE(3,f.selected[0]*96+80);
  assert.throws(()=>checkCoverRefinement(f.coarse,state,cover,exact));
});
