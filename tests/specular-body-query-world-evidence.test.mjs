import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const report=async name=>JSON.parse(await readFile(new URL('../docs/evidence/specular-body-query-2026-11-03/'+name+'.json',import.meta.url)));

test('actual recovered A/B/A closes useful-cost rejection, not an accepted speedup',async()=>{
  const arms=[];
  for(const name of ['world-cost-original-before-v3','world-cost-candidate-v3','world-cost-original-after-v3']) {
    const arm=await report(name);assert.equal(arm.frames,240);
    assert.equal(arm.snapshot.gpuFrame.count,120);
    assert.equal(arm.snapshot.gpuPassTruncated,false);assert.equal(arm.snapshot.gpuCapability.available,true);
    arms.push(arm.snapshot.gpuFrame);
  }
  assert.ok(arms[1].median>arms[0].median&&arms[1].median>arms[2].median);
  assert.ok(Math.abs(arms[2].median/arms[0].median-1)<.005);
  const executed=await report('world-original-after-status-v3');
  assert.equal(executed.sourceFrames.original,240);assert.equal(executed.sourceFrames.candidate,0);
  assert.equal(executed.sourceFrames.fallback,0);assert.equal(executed.sourceFrames.comparison,0);
  const retired=await report('world-retired-status-v3');
  assert.equal(retired.ready,false);assert.equal(retired.transport.live,0);
  assert.equal(retired.transport.readyCandidate,false);
});
