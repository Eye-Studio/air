import test from 'node:test';
import assert from 'node:assert/strict';
import {makeCases,policies,verifyRaw} from '../tools/exposure-dark-empty-gpu.mjs';

const bytes=rows=>{
  const buffer=Buffer.alloc(32);rows.flat().forEach((v,i)=>buffer.writeFloatLE(v,i*4));return buffer;
};
const lit=[64*Math.log(.3),64],black=[0,0],marker=[-64,0];
test('GPU fixture exports exactly three policies and eight raw-F32 input cases without executing GPU',()=>{
  assert.deepEqual(policies.map(p=>p.name),['legacy','protected','darkEmpty']);
  const cases=makeCases();assert.deepEqual(cases.map(c=>c.name),[
    'allblack','allNaN','halfblack','onewholelitquarter','uniformnight','subthreshold','threshold','mixedinvalidblack']);
  for(const c of cases){assert.equal(c.data.byteLength,4096);for(let i=3;i<1024;i+=4)assert.equal(c.data[i],1);}
  assert.equal(cases[1].data.filter(Number.isNaN).length,768);
  assert.equal(cases[7].data.filter(Number.isNaN).length,384);
  assert.equal(cases[3].data.filter((v,i)=>i%4===0&&v>0).length,64);
  assert.equal(cases[6].data[0],Math.fround(1e-8));
});
test('independent raw32B oracle retains all-valid dark, rejects partial-invalid dark and allNaN',()=>{
  const current=policies[2],protectedPolicy=policies[1],legacy=policies[0];
  for(const name of ['allblack','subthreshold']) {
    assert.equal(verifyRaw(name,current,bytes([marker,marker,marker,marker])).decoded.darkSamples,256);
    assert.equal(verifyRaw(name,protectedPolicy,bytes([black,black,black,black])).decoded,null);
    assert.equal(verifyRaw(name,legacy,bytes(Array(4).fill([64*Math.log(1e-4),64]))).decoded.samples,256);
  }
  assert.equal(verifyRaw('mixedinvalidblack',current,bytes([marker,black,marker,black])).decoded,null);
  assert.equal(verifyRaw('allNaN',current,bytes([black,black,black,black])).decoded,null);
  assert.throws(()=>verifyRaw('allNaN',current,bytes([marker,marker,marker,marker])));
  assert.throws(()=>verifyRaw('allblack',current,bytes([black,black,black,black])));
});
test('real accepted groups must match protected bytes and mixed quarters remain .3',()=>{
  const reference=bytes([black,lit,black,black]),current=bytes([marker,lit,marker,marker]);
  const result=verifyRaw('onewholelitquarter',policies[2],current,reference);
  assert.equal(result.decoded.samples,64);assert.equal(result.decoded.darkSamples,192);
  assert.ok(Math.abs(result.decoded.luminance-.3)<1e-7);
  const corrupted=Buffer.from(current);corrupted.writeFloatLE(corrupted.readFloatLE(8)+1e-5,8);
  assert.throws(()=>verifyRaw('onewholelitquarter',policies[2],corrupted,reference));
});
test('threshold case authenticates rounded-dot boundary behavior against protected control',()=>{
  const accepted=bytes(Array(4).fill([64*Math.log(1e-4),64])),empty=bytes(Array(4).fill(black));
  assert.equal(verifyRaw('threshold',policies[2],accepted,accepted).acceptedSamples,256);
  assert.equal(verifyRaw('threshold',policies[2],bytes(Array(4).fill(marker)),empty).decoded.darkEmpty,true);
  assert.throws(()=>verifyRaw('threshold',policies[2],empty,accepted));
  assert.throws(()=>verifyRaw('threshold',policies[1],bytes(Array(4).fill([0,32]))));
});
