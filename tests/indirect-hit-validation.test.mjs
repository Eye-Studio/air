import test from 'node:test';
import assert from 'node:assert/strict';
import {makeIndirectHitCases,packIndirectHitInputs,compareIndirectHitReference,summarizeIndirectHitQualification,compareIndirectComposedReference}
  from '../tools/helpers/indirect-hit-validation.mjs';

const lane=(hit=false)=>({origin:[1,2,3,0],direction:[1,0,0,0],hitNormalT:hit?[1,0,0,2]:[0,0,0,0],
  hitColorEmission:hit?[.5,.5,.5,0]:[0,0,0,0],meta:hit?[1,0,1,0]:[1,1,0,0],radiance:hit?[1,2,3,1]:[0,0,0,0]});
test('reference inputs retain exact F32 coordinates and explicit tagged 80B hit slots',()=>{
  const bytes=packIndirectHitInputs([lane(),lane(true),lane(),lane()]);
  assert.equal(bytes.byteLength,320);const u=new Uint32Array(bytes.buffer),f=new Float32Array(bytes.buffer);
  assert.deepEqual(Array.from(u.slice(36,40)),[1,1,0,0]);
  assert.deepEqual(Array.from(f.slice(20,24)),[1,2,3,0]);
  assert.ok(u.slice(0,20).every(x=>x===0));
  assert.throws(()=>packIndirectHitInputs([lane(),lane(),lane(),lane()],0));
});
test('composed reference preserves lane order/weight/alpha and rejects RGB or publication errors',()=>{
  const record={mode:'lit-15',pixel:{diffuse:[.5,.5,.5,0],staged:[0,0,0,7.25]},
    lanes:[{meta:[1,1,0,0]},{meta:[1,0,1,0]},{meta:[1,1,0,0]},{meta:[1,0,1,0]}],output:[1,1,1,7.25]};
  const reference=Array.from({length:16},(_,i)=>i%4===3?1:2);
  assert.equal(compareIndirectComposedReference(record,reference,reference).maxError,0);
  assert.throws(()=>compareIndirectComposedReference({...record,output:[1.01,1,1,7.25]},reference,reference));
  assert.throws(()=>compareIndirectComposedReference({...record,output:[1,1,1,0]},reference,reference));
  assert.equal(compareIndirectComposedReference({...record,mode:'missing-hit-root',output:['NaN','NaN','NaN','NaN']},reference,reference).omitted,true);
  const missing=reference.slice();missing[3]=NaN;assert.throws(()=>compareIndirectComposedReference(record,reference,missing));
  const overflow=reference.map((v,i)=>i%4===3?v:3e38);
  assert.throws(()=>compareIndirectComposedReference(record,overflow,overflow),/overflow/);
  assert.throws(()=>compareIndirectComposedReference({...record,pixel:{...record.pixel,diffuse:[3e38,3e38,3e38,0]}},reference,reference),/overflow/);
});
test('zero-distance hits remain valid and malformed fields cannot disappear through filtering',()=>{
  const hits=[lane(),lane(true),lane(),lane()];hits[1].hitNormalT[3]=0;
  assert.equal(new Uint32Array(packIndirectHitInputs(hits).buffer)[37],1);
  for(const field of ['origin','direction','hitNormalT','hitColorEmission','radiance']) {
    const bad=structuredClone(hits);bad[1][field][3]=NaN;
    assert.throws(()=>packIndirectHitInputs(bad));
  }
  const badSky=structuredClone(hits);badSky[0].hitNormalT[3]=NaN;assert.throws(()=>packIndirectHitInputs(badSky));
  const stale=structuredClone(hits);stale[1].meta[0]=2;assert.throws(()=>packIndirectHitInputs(stale));
  const pending=structuredClone(hits);pending[1].meta=[1,0,0,0];assert.throws(()=>packIndirectHitInputs(pending));
  const inactive=structuredClone(hits);for(const l of inactive)l.meta=[0,0,0,0];
  assert.throws(()=>packIndirectHitInputs(inactive),/disappeared/);
  assert.equal(packIndirectHitInputs(inactive,1,{allowInactive:true}).length,320);
});
test('reference comparison rejects mismatch, missing completion and false pending state',()=>{
  const lanes=[lane(),lane(true),lane(),lane()], ref=Array(16).fill(NaN),frame=new Float32Array(128);
  frame[40]=1;frame[43]=36;frame[44]=1;ref.splice(4,4,1,2,3,1);
  assert.equal(compareIndirectHitReference(lanes,ref,frame)[0].lit,true);
  const wrong=ref.slice();wrong[4]=1.1;assert.throws(()=>compareIndirectHitReference(lanes,wrong,frame));
  const incomplete=ref.slice();incomplete[7]=NaN;assert.throws(()=>compareIndirectHitReference(lanes,incomplete,frame));
  assert.throws(()=>compareIndirectHitReference(lanes,ref,frame,{omittedHit:true}));
  lanes[1].meta=[1,2,0,0];assert.equal(compareIndirectHitReference(lanes,ref,frame,{omittedHit:true})[0].pending,true);
});
test('Sun variants preserve the current surface basis and no-Sun/atmosphere/noGI independently',()=>{
  const frame=new Float32Array(128);frame[43]=36;frame[44]=1;frame[46]=1;frame[63]=1;
  const cases=makeIndirectHitCases(frame,{up:[0,1,0],north:[1,0,0]});
  assert.equal(cases.length,9);assert.equal(cases.find(r=>r.mode==='sun-off').frame[43],0);
  assert.equal(cases.find(r=>r.mode==='atmosphere-off').frame[46],0);
  assert.equal(cases.find(r=>r.mode==='no-gi').frame[63],0);
  assert.equal(frame[43],36);assert.equal(frame[46],1);
});
test('qualification requires positive lit energy as well as omission controls',()=>{
  const results=['active','lit-15','lit-45','lit-75','sun-off','atmosphere-off','missing-hit-root','missing-sun-root','no-gi'].map(mode=>({
    mode,comparison:[{lit:true,energy:mode==='sun-off'?0:1,pending:mode==='missing-hit-root'}],
    output:mode.startsWith('missing-')?['NaN','NaN','NaN','NaN']:mode==='no-gi'?[.5,.5,.5,7.25]:[1,2,3,7.25]}));
  assert.equal(summarizeIndirectHitQualification(results).passed,true);
  const black=structuredClone(results);for(const r of black)for(const h of r.comparison)h.energy=0;
  assert.throws(()=>summarizeIndirectHitQualification(black),/All-black/);
  const missing=structuredClone(results);missing.find(r=>r.mode==='missing-hit-root').output=[0,0,0,0];
  assert.throws(()=>summarizeIndirectHitQualification(missing));
  assert.throws(()=>summarizeIndirectHitQualification(results.filter(r=>r.mode!=='active')));
  const duplicate=structuredClone(results);duplicate[0].mode='lit-15';assert.throws(()=>summarizeIndirectHitQualification(duplicate));
  const vacuous=structuredClone(results);vacuous.find(r=>r.mode==='sun-off').comparison=[];
  assert.throws(()=>summarizeIndirectHitQualification(vacuous),/Nonempty/);
});
