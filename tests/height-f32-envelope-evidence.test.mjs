import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyHeightF32EnvelopeEvidence} from '../tools/height-f32-envelope-evidence.mjs';

const e=loadRocketEvidence(new URL('../docs/evidence/height-f32-envelope-20261111/',import.meta.url),[]);
const files=e.archive.cases.scalar.files,read=n=>{assert.ok(files[n],n);return e.blob(files[n]);};
test('actual RTX scalar height outputs need and satisfy the explicit arithmetic reserve',()=>{
  assert.equal(e.manifest.sha256,'4648ca9af6e55942153a51c0c847a04d819ea2446511ce0113138279f8973e58');
  assert.deepEqual(verifyHeightF32EnvelopeEvidence(read),e.manifest.result);
  assert.ok(read('probe/bound-source.mjs').equals(readFileSync(new URL('../engine/world/height-f32-envelope.mjs',import.meta.url))));
  const actual=read('probe/actual.bin');assert.deepEqual([0,4,8,12].map(k=>actual.readFloatLE(k)),[0,-(2**-13),0,0]);
});
test('real-texel arithmetic cases reproduce the authenticated planet source and fixed seed',()=>{
  const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const field=p.blob(p.archive.cases.attribution.files['probe/global-relief.bin']);
  assert.equal(createHash('sha256').update(field).digest('hex'),JSON.parse(read('probe/report.json')).fieldSha256);
  const data=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length)),rows=JSON.parse(read('probe/cases.json'));
  let seed=0x1986;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
  const d=data[15],c=data[d+37];
  for(let i=0;i<512;i++){
    const P=data[16+Math.floor(random()*data[2]*data[3])],A=data[d+40+Math.floor(random()*513*513)],C=data[c+40+Math.floor(random()*513*513)];
    const w=random(),m=random(),alpha=random();assert.deepEqual(rows[i+6],{name:'actual-texels-'+i,values:[P,A,C,alpha,w,m,0,0].map(Math.fround)});
  }
});
test('scalar verifier rejects raw outputs, source inputs and claimed bounds tampering',()=>{
  for(const n of ['probe/actual.bin','probe/input.bin']){
    const b=Buffer.from(read(n));if(n.endsWith('actual.bin'))b.writeFloatLE(1e9,0);else b[0]^=1;
    assert.throws(()=>verifyHeightF32EnvelopeEvidence(p=>p===n?b:read(p)));
  }
  const bounds=JSON.parse(read('probe/bounds.json'));bounds[0].min=1;
  assert.throws(()=>verifyHeightF32EnvelopeEvidence(n=>n==='probe/bounds.json'?Buffer.from(JSON.stringify(bounds)):read(n)));
});
