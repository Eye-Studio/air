import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {classifyEnvelopeRay} from '../engine/world/envelope-ray-classifier.mjs';

const source=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const composed=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]);
const replay=loadRocketEvidence(new URL('../docs/evidence/relief-classifier-20261111/',import.meta.url),[]);
const read=(e,c,n)=>e.blob(e.archive.cases[c].files['probe/'+n]);
const bytes=read(source,'attribution','global-relief.bin'),packet=()=>new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
const options={opaqueActorElision:true,affineVertical:true,heightPolynomial:true,supportCrossings:true};

test('support-aware complete field encloses retained GPU values and preserves all default results',()=>{
  const contexts=JSON.parse(read(composed,'composed','contexts.json')),actual=read(composed,'composed','actual.bin');
  const model=buildComposedReliefEnvelope(packet(),options),base=buildComposedReliefEnvelope(packet());
  assert.equal(model.pointSupportPolicy,'crossing-union');let bounded=0,newlyBounded=0;
  for(const[i,c]of contexts.entries()){
    assert.deepEqual(base.querySegment(c),c.bound);const b=model.querySegment(c);if(b.status==='unknown')continue;
    if(c.bound.status==='unknown')newlyBounded++;
    for(let phase=0;phase<5;phase++){
      const h=actual.readFloatLE((i*5+phase)*32);assert.ok(b.field.min<=h&&h<=b.field.max);bounded++;
    }
  }
  console.log(JSON.stringify({bounded,newlyBounded,scope:'Retained GPU field values, not a new full-field GPU run'}));
  assert.equal(bounded,9575);assert.equal(newlyBounded,577);
  assert.throws(()=>buildComposedReliefEnvelope(packet(),{supportCrossings:1}),TypeError);
});

test('unchanged 128-query policy retains complete coverage and cannot interpret exhaustion as miss',()=>{
  const model=buildComposedReliefEnvelope(packet(),options),inputs=JSON.parse(read(replay,'classifier','inputs.json'));
  const policy=JSON.parse(read(replay,'classifier','report.json')).policy,counts={clear:0,blocked:0,unknown:0},reasons={};let queries=0;
  for(const input of inputs.slice(0,273)){
    const r=classifyEnvelopeRay({...policy,t0:input.t0,t1:input.t1,query:(t0,t1)=>model.querySegment({...input,t0,t1})});
    counts[r.status]++;queries+=r.queries;assert.equal(r.gpuCertified,false);assert.equal(r.firstRootCertified,false);
    if(r.status!=='blocked'){
      assert.equal(r.leaves[0].t0,input.t0);assert.equal(r.leaves.at(-1).t1,input.t1);
      for(let i=1;i<r.leaves.length;i++)assert.equal(r.leaves[i-1].t1,r.leaves[i].t0);
    }
    for(const l of r.leaves)if(l.kind==='unknown')reasons[l.reason]=(reasons[l.reason]??0)+1;
  }
  console.log(JSON.stringify({counts,queries,reasons,scope:'CPU classification only; not GPU/FPS acceptance'}));
  assert.deepEqual(counts,{clear:0,blocked:0,unknown:273});assert.equal(queries,18803);
  assert.deepEqual(reasons,{'actor: Coordinate envelope unknown: F32 coordinate interval: atan2 y crosses zero or may flush':283});
});
