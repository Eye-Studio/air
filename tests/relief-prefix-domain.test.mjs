import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {classifyEnvelopeRay} from '../engine/world/envelope-ray-classifier.mjs';
import {boundPackedLodAltitudeMotion} from '../engine/terrain/lod-packed-altitude-motion.mjs';
import {boundHistoricalPackedMotion} from './helpers/lod-f32-reference-history.mjs';

test('retained canonical field supplies only contiguous positive prefix domains',()=>{
  const source=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const replay=loadRocketEvidence(new URL('../docs/evidence/relief-classifier-20261111/',import.meta.url),[]);
  const get=(e,c,n)=>e.blob(e.archive.cases[c].files['probe/'+n]);
  const bytes=get(source,'attribution','global-relief.bin');
  const packet=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  const model=buildComposedReliefEnvelope(packet);
  const inputs=JSON.parse(get(replay,'classifier','inputs.json'));
  const selected=inputs;
  assert.equal(selected.length,276);
  let positive=0,unresolved=0;
  const motion={historicalBounded:0,bounded:0,unknown:0};
  for(const [index,input]of selected.entries()){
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
    if(index<273&&result.firstUnresolved){
      const domain={...input,t0:result.firstUnresolved.t0,t1:result.firstUnresolved.t1};
      motion.historicalBounded+=boundHistoricalPackedMotion(domain).kind!=='fallback';
      const candidate=boundPackedLodAltitudeMotion(domain);
      if(candidate.kind==='fallback')motion.unknown++;
      else{
        motion.bounded++;
        assert.equal(candidate.runtimeAdmitted,false);assert.equal(candidate.gpuCertified,false);
        assert.ok(candidate.referenceValueErrorUpperM>0);
      }
    }
  }
  assert.ok(positive>0&&unresolved>0);
  assert.deepEqual(motion,{historicalBounded:16,bounded:272,unknown:1});
  console.log(JSON.stringify({motion,scope:'Retained front-domain CPU reference model, not GPU/root/normal or FPS acceptance'}));
});
