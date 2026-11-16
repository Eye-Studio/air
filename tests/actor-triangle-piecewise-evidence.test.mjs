import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadTerrainDemandFixture} from '../tools/partitioned-terrain-demand.mjs';
import {createActorTrianglePiecewiseGradient} from '../engine/world/actor-triangle-piecewise-gradient.mjs';

test('retained16 cross-cell enclosures remain conservative, not final-target acceptance',()=>{
  const input=loadTerrainDemandFixture();
  const receipt=JSON.parse(readFileSync(new URL('../docs/evidence/partitioned-terrain-demand-20261116.json',import.meta.url)));
  assert.equal(receipt.receiptSHA256,input.receiptSHA256);
  const assessor=createActorTrianglePiecewiseGradient(input.packet);
  let passed=0;
  assert.equal(receipt.unresolved.length,16);
  for(const triangle of receipt.unresolved){
    const r=assessor.assess({vertices:triangle.worldVertices.map(v=>v.position),...input.descriptor.frame});
    assert.equal(r.status,'bounded');assert.ok(r.cellCount>=1&&r.cellCount<=4);
    assert.equal(r.scalarSourceQueries,0);assert.equal(r.runtimeAdmitted,false);
    const magnitude=Math.max(Math.abs(r.residual.min),Math.abs(r.residual.max));
    assert.ok(Number.isFinite(magnitude));if(magnitude<=triangle.errorLimitMeters)passed++;
  }
  assert.equal(passed,0);
});
