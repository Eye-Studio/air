import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {classifyEnvelopeRay} from '../engine/world/envelope-ray-classifier.mjs';

const source=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const replay=loadRocketEvidence(new URL('../docs/evidence/relief-classifier-20261111/',import.meta.url),[]);
const get=(e,c,n)=>e.blob(e.archive.cases[c].files['probe/'+n]);
test('explicit finite-angle graph is classified with unchanged complete-coverage policy and budget',()=>{
  const raw=get(source,'attribution','global-relief.bin'),packet=new Float32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length));
  const model=buildComposedReliefEnvelope(packet,{opaqueActorElision:true,affineVertical:true,heightPolynomial:true,supportCrossings:true,stablePointAngles:true});
  const inputs=JSON.parse(get(replay,'classifier','inputs.json')),policy=JSON.parse(get(replay,'classifier','report.json')).policy;
  const counts={clear:0,blocked:0,unknown:0};let queries=0;
  assert.equal(model.pointAnglePolicy,'finite-linear-near-zero');
  for(const input of inputs.slice(0,273)){
    const result=classifyEnvelopeRay({...policy,t0:input.t0,t1:input.t1,query:(t0,t1)=>model.querySegment({...input,t0,t1})});
    counts[result.status]++;queries+=result.queries;assert.equal(result.gpuCertified,false);assert.equal(result.firstRootCertified,false);
    if(result.status!=='blocked'){
      assert.equal(result.leaves[0].t0,input.t0);assert.equal(result.leaves.at(-1).t1,input.t1);
      for(let i=1;i<result.leaves.length;i++)assert.equal(result.leaves[i-1].t1,result.leaves[i].t0);
    }
  }
  console.log(JSON.stringify({counts,queries,scope:'Changed shader graph CPU operation-model only; not current canonical WGSL or GPU/ray/FPS acceptance'}));
  assert.deepEqual(counts,{clear:273,blocked:0,unknown:0});
  assert.equal(queries,12237);
});
