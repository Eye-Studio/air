import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {classifyEnvelopeRay} from '../engine/world/envelope-ray-classifier.mjs';

test('retained canonical field supplies only contiguous positive prefix domains',()=>{
  const source=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const replay=loadRocketEvidence(new URL('../docs/evidence/relief-classifier-20261111/',import.meta.url),[]);
  const get=(e,c,n)=>e.blob(e.archive.cases[c].files['probe/'+n]);
  const bytes=get(source,'attribution','global-relief.bin');
  const packet=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  const model=buildComposedReliefEnvelope(packet);
  const inputs=JSON.parse(get(replay,'classifier','inputs.json'));
  const selected=[...inputs.slice(0,4),...inputs.filter(v=>v.name.endsWith('-control'))];
  assert.equal(selected.length,7);
  let positive=0,unresolved=0;
  for(const input of selected){
    const result=classifyEnvelopeRay({t0:input.t0,t1:input.t1,maxQueries:128,
      stopAtFirstUnresolved:true,query:(t0,t1)=>model.querySegment({...input,t0,t1})});
    assert.equal(result.coverageComplete,true);
    assert.equal(result.firstRootCertified,false);assert.equal(result.gpuCertified,false);
    let end=input.t0;
    for(const leaf of result.leaves){
      if(leaf.kind!=='clear')break;
      assert.equal(leaf.t0,end);
      const recomputed=model.querySegment({...input,t0:leaf.t0,t1:leaf.t1});
      assert.equal(recomputed.status,'bounded');assert.ok(recomputed.field.min>0);
      end=leaf.t1;positive++;
    }
    if(result.positivePrefix)assert.equal(result.positivePrefix.t1,end);
    if(result.firstUnresolved){unresolved++;assert.equal(result.firstUnresolved.t0,end);}
  }
  assert.ok(positive>0&&unresolved>0);
});
