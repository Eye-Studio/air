import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {classifyEnvelopeRay} from '../engine/world/envelope-ray-classifier.mjs';

const source=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const composed=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]);
const replay=loadRocketEvidence(new URL('../docs/evidence/relief-classifier-20261111/',import.meta.url),[]);
const elision=loadRocketEvidence(new URL('../docs/evidence/point-pair-elision-20261111/',import.meta.url),[]);
const bytes=source.blob(source.archive.cases.attribution.files['probe/global-relief.bin']);
const packet=()=>new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
const from=(e,c,n)=>e.blob(e.archive.cases[c].files[n]);
const contexts=JSON.parse(from(composed,'composed','probe/contexts.json'));
const inputs=JSON.parse(from(replay,'classifier','probe/inputs.json'));

test('opt-in opaque model encloses actual elided RTX field; default model remains byte-for-byte equivalent in results',()=>{
  const candidate=buildComposedReliefEnvelope(packet(),{opaqueActorElision:true}),baseline=buildComposedReliefEnvelope(packet());
  const actual=from(elision,'elision','scalar/probe/candidate-actual.bin');
  assert.ok(from(composed,'composed','probe/contexts.json').equals(from(elision,'elision','scalar/probe/contexts.json')),
    'Archived scalar sample ordering must match composed contexts exactly');
  assert.equal(actual.length,contexts.length*5*32);
  assert.equal(candidate.fieldPolicy,'point-pair-exact-one-elision');
  assert.equal(baseline.fieldPolicy,'canonical-height-polynomial');
  let opaque=0,newlyBounded=0;
  for(const [i,c]of contexts.entries()){
    assert.deepEqual(baseline.querySegment(c),c.bound);
    const bound=candidate.querySegment(c);
    if(bound.heightPolicy!=='opaque-actor'){assert.deepEqual(bound,c.bound);continue;}
    opaque++;if(c.bound.status==='unknown')newlyBounded++;
    assert.equal(bound.actor.weight.min,1);assert.equal(bound.actor.weight.max,1);
    assert.deepEqual(bound.mask,{min:0,max:0});
    assert.equal(bound.parent,undefined);assert.equal(bound.camera,undefined);
    assert.equal(bound.gpuCertified,false);
    assert.ok(Object.isFrozen(bound)&&Object.isFrozen(bound.field));
    for(let phase=0;phase<5;phase++){
      const field=actual.readFloatLE((i*5+phase)*32);
      assert.ok(bound.field.min<=field&&field<=bound.field.max,`field ${i}/${phase}`);
    }
  }
  assert.equal(opaque,821);assert.equal(newlyBounded,304);
  console.log(JSON.stringify({opaque,newlyBounded,scope:'CPU bounds versus retained RTX scalar values, not runtime visibility'}));
});

test('opaque snapshots survive packet mutation and v3 has no camera correction',()=>{
  const p=packet(),model=buildComposedReliefEnvelope(p,{opaqueActorElision:true});
  const c=contexts.find(c=>model.querySegment(c).heightPolicy==='opaque-actor');assert.ok(c);
  const bound=model.querySegment(c);p.fill(0);assert.deepEqual(model.querySegment(c),bound);
  const original=packet(),actor=original[15],v3=original.slice(0,original[actor+37]);
  v3[0]=3;v3[actor+37]=0;
  const older=buildComposedReliefEnvelope(v3,{opaqueActorElision:true});
  assert.equal(older.version,3);assert.deepEqual(older.querySegment(c),bound);
  v3.fill(0);assert.deepEqual(older.querySegment(c),bound);
});

test('active blends and camera corrections retain the complete fallback',()=>{
  const model=buildComposedReliefEnvelope(packet(),{opaqueActorElision:true});
  for(const name of ['actor-blend','camera-correction']){
    const c=contexts.find(c=>c.name===name);assert.ok(c);
    assert.deepEqual(model.querySegment(c),c.bound);
  }
  assert.throws(()=>buildComposedReliefEnvelope(packet(),{opaqueActorElision:1}),TypeError);
});

test('captured clipped rays retain unknown on exhaustion and preserve gap-free interval coverage',()=>{
  const model=buildComposedReliefEnvelope(packet(),{opaqueActorElision:true});
  const policy=JSON.parse(from(replay,'classifier','probe/report.json')).policy;
  const counts={clear:0,blocked:0,unknown:0};let queries=0;
  for(const input of inputs.slice(0,273)){
    const r=classifyEnvelopeRay({...policy,t0:input.t0,t1:input.t1,query:(t0,t1)=>model.querySegment({...input,t0,t1})});
    counts[r.status]++;queries+=r.queries;
    assert.equal(r.gpuCertified,false);assert.equal(r.firstRootCertified,false);
    if(r.status!=='blocked'){
      assert.equal(r.leaves[0].t0,input.t0);assert.equal(r.leaves.at(-1).t1,input.t1);
      for(let i=1;i<r.leaves.length;i++)assert.equal(r.leaves[i-1].t1,r.leaves[i].t0);
    }
  }
  console.log(JSON.stringify({counts,queries,scope:'CPU classifier only; no GPU/FPS or completed visibility claim'}));
  assert.equal(counts.clear+counts.blocked+counts.unknown,273);
  assert.deepEqual(counts,{clear:0,blocked:0,unknown:273});
  assert.equal(queries,34944);
});
