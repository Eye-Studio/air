import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadTerrainDemandFixture} from '../tools/partitioned-terrain-demand.mjs';
import {createActorCellTriangleTaylor} from '../engine/world/actor-cell-triangle-taylor.mjs';

test('retained tile9 triangles preserve one final-target pass without a training or runtime claim',()=>{
  const input=loadTerrainDemandFixture();
  const receipt=JSON.parse(readFileSync(new URL('../docs/evidence/partitioned-terrain-demand-20261116.json',import.meta.url)));
  assert.equal(receipt.receiptSHA256,input.receiptSHA256);
  const assessor=createActorCellTriangleTaylor(input.packet),bounded=[],results=[];
  receipt.unresolved.forEach((triangle,index)=>{
    const result=assessor.assess({vertices:triangle.worldVertices.map(v=>v.position),...input.descriptor.frame});
    results.push(result);
    if(result.status==='bounded')bounded.push({index,result,target:triangle.errorLimitMeters});
  });
  // Captured before extracting the shared derivative kernel, not regenerated
  // from the candidate after refactoring.
  assert.equal(createHash('sha256').update(JSON.stringify(results)).digest('hex'),
    '7d5c430fcd8346612d7a3f0cf94cd2bfdc3b3189a56cf99746a6ecb71bfb032a');
  assert.deepEqual(bounded.map(v=>v.index),[10,13]);
  const magnitude=r=>Math.max(Math.abs(r.min),Math.abs(r.max));
  assert.ok(magnitude(bounded[0].result.residual)<bounded[0].target);
  assert.ok(magnitude(bounded[0].result.residual)>bounded[0].target*.8);
  assert.ok(magnitude(bounded[1].result.residual)>bounded[1].target);
  for(const {result} of bounded){
    assert.equal(result.runtimeAdmitted,false);assert.equal(result.wgslAgreementProven,false);
    assert.equal(result.mathAtan2AgreementProven,false);
  }
});
