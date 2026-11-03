import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {analyzePrimaryBurstSeries} from '../tools/analyze-primary-burst-series.mjs';
const read=async name=>JSON.parse(await readFile(new URL('../docs/evidence/primary-burst-epochs-2026-11-03/'+name+'.json',import.meta.url),'utf8'));
const fixture=()=>Promise.all(['off-1','on-2','off-2'].map(read));
test('actual canonical/seed/canonical reports give reversible lower whole-GPU cost',async()=>{
  const result=analyzePrimaryBurstSeries(await fixture());
  assert.deepEqual(result.epochs,[2,3,4]);assert.deepEqual(result.wholeGpuMedianMs,[7.667712,6.5536,7.733248]);
  assert.equal(result.lowerCostThanBothControls,true);
  assert.ok(result.reductionPercentAgainstControls.every(n=>n>14&&n<16));
});
test('first warm-up series cannot be substituted across atmosphere families',async()=>{
  const reports=await fixture(),first=await read('on-1');first.gpuTimingEpoch=3;
  reports[1]=first;
  assert.throws(()=>analyzePrimaryBurstSeries(reports),/Pass-family mismatch/);
});
test('bad modes, epochs, source poses, incomplete samples and truncation reject',async()=>{
  const original=await fixture();
  for(const change of [r=>r[1].primarySelectionStable=false,r=>r[1].gpuTimingEpoch=2,
    r=>r[1].snapshot.gpuFrame.count=119,r=>r[1].snapshot.gpuPassTruncated=true,
    r=>r[1].frames=239,r=>r[1].snapshot.gpuFrame.median=NaN,
    r=>r[1].primarySelection.resource.enabled=false,
    r=>{r[1].primarySelection.position.x++;r[1].primarySelectionEnd.position.x++;},
    r=>r[1].snapshot.gpuPasses['pro-trace'].count=119]){
    const reports=structuredClone(original);change(reports);assert.throws(()=>analyzePrimaryBurstSeries(reports));
  }
});
