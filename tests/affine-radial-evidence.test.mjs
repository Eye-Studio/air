import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {boundRadialAltitude} from '../engine/world/radial-altitude-envelope.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {classifyEnvelopeRay} from '../engine/world/envelope-ray-classifier.mjs';

const altitude=loadRocketEvidence(new URL('../docs/evidence/radial-altitude-20261111/',import.meta.url),[]);
const source=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const replay=loadRocketEvidence(new URL('../docs/evidence/relief-classifier-20261111/',import.meta.url),[]);
const read=(e,c,n)=>e.blob(e.archive.cases[c].files[n]);

test('affine radial option encloses all supported retained RTX samples while default bounds stay exact',()=>{
  const contexts=JSON.parse(read(altitude,'altitude','probe/contexts.json')),actual=read(altitude,'altitude','probe/actual.bin');
  assert.equal(contexts.length,2462);assert.equal(actual.length,contexts.length*5*16);let enclosed=0,narrower=0;
  for(const [i,c]of contexts.entries()){
    assert.deepEqual(boundRadialAltitude(c),c.bound);
    const b=boundRadialAltitude({...c,affineVertical:true});
    if(b.status==='unknown')continue;
    for(let phase=0;phase<5;phase++){
      const h=actual.readFloatLE((i*5+phase)*16);assert.ok(b.altitude.min<=h&&h<=b.altitude.max,`RTX altitude ${i}/${phase}`);enclosed++;
    }
    if(c.bound.status==='bounded'&&b.altitude.max-b.altitude.min<c.bound.altitude.max-c.bound.altitude.min)narrower++;
  }
  assert.equal(enclosed,12305);assert.equal(narrower,2457);
  console.log(JSON.stringify({enclosed,narrower,scope:'Retained RTX values, not a new GPU run or universal compiler proof'}));
});

test('changed CPU traversal keeps complete coverage and distinguishes unresolved rays without cap changes',()=>{
  const bytes=read(source,'attribution','probe/global-relief.bin'),packet=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  const model=buildComposedReliefEnvelope(packet,{opaqueActorElision:true,affineVertical:true,heightPolynomial:true});
  assert.equal(model.altitudePolicy,'affine-ray-vertical');
  assert.equal(model.compositionPolicy,'bounded-height-polynomial');
  const inputs=JSON.parse(read(replay,'classifier','probe/inputs.json')),policy=JSON.parse(read(replay,'classifier','probe/report.json')).policy;
  const counts={clear:0,blocked:0,unknown:0},reasons={};let queries=0;
  for(const input of inputs.slice(0,273)){
    const r=classifyEnvelopeRay({...policy,t0:input.t0,t1:input.t1,query:(t0,t1)=>model.querySegment({...input,t0,t1})});
    counts[r.status]++;queries+=r.queries;assert.equal(r.gpuCertified,false);assert.equal(r.firstRootCertified,false);
    if(r.status!=='blocked'){
      assert.equal(r.leaves[0].t0,input.t0);assert.equal(r.leaves.at(-1).t1,input.t1);
      for(let i=1;i<r.leaves.length;i++)assert.equal(r.leaves[i-1].t1,r.leaves[i].t0);
    }
    for(const l of r.leaves)if(l.kind==='unknown')reasons[l.reason]=(reasons[l.reason]??0)+1;
  }
  console.log(JSON.stringify({counts,queries,reasons,scope:'Changed CPU model only; no GPU/FPS acceptance'}));
  assert.equal(counts.clear+counts.blocked+counts.unknown,273);
  assert.deepEqual(counts,{clear:0,blocked:0,unknown:273});assert.equal(queries,34944);
});

test('composed signed-weight policy encloses retained full RTX fields without changing default bounds',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]);
  const contexts=JSON.parse(read(e,'composed','probe/contexts.json')),actual=read(e,'composed','probe/actual.bin');
  const bytes=read(source,'attribution','probe/global-relief.bin'),packet=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  const base=buildComposedReliefEnvelope(packet),model=buildComposedReliefEnvelope(packet,{opaqueActorElision:true,affineVertical:true,heightPolynomial:true});
  assert.deepEqual(base.querySegment({...contexts[0],affineVertical:true}),base.querySegment(contexts[0]),'Call arguments must not override the model policy');
  assert.throws(()=>buildComposedReliefEnvelope(packet,{heightPolynomial:1}),TypeError);
  let enclosed=0,newBounds=0;
  for(const[i,c]of contexts.entries()){
    assert.deepEqual(base.querySegment(c),c.bound);const b=model.querySegment(c);if(b.status==='unknown')continue;
    if(c.bound.status==='unknown')newBounds++;
    for(let phase=0;phase<5;phase++){const value=actual.readFloatLE((i*5+phase)*32);assert.ok(value>=b.field.min&&value<=b.field.max);enclosed++;}
  }
  assert.equal(enclosed,9575);assert.equal(newBounds,577);
  console.log(JSON.stringify({enclosed,newBounds,scope:'CPU composition versus retained RTX fields only'}));
});
