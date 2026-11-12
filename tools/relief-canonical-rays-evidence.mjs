import assert from 'node:assert/strict';
import {createReliefWavefront} from './relief-wavefront.mjs';
import {packReliefWavefront,decodeReliefWavefront} from './relief-wavefront-packet.mjs';
import {checkReliefSplitChannels} from './relief-split-check.mjs';
import {decodeReliefSplitTimestamps} from './relief-split-profile.mjs';

/** Replay bounded host admission using retained actual GPU rows. This checks
 * evidence accounting, not continuous correctness of interval arithmetic. */
export function verifyCanonicalRayDiagnostic(read, {rawRays,bases,portableAngles=false}) {
  const report=JSON.parse(read('probe/report.json'));
  assert.equal(report.passed,true);assert.equal(report.canonicalGraph,true);
  assert.equal(typeof portableAngles,'boolean');assert.equal(report.portableAngles,portableAngles?true:undefined);
  assert.equal(report.canonicalRayDiagnostic.maxQueries,8);
  const rays=[];
  for(let at=0;at<rawRays.length;at+=128)if(rawRays.readUInt32LE(at+124)===0x41515259)
    rays.push({origin:[0,4,8].map(k=>rawRays.readFloatLE(at+k)),direction:[16,20,24].map(k=>rawRays.readFloatLE(at+k)),lo:rawRays.readFloatLE(at+32),hi:rawRays.readFloatLE(at+36)});
  assert.equal(rays.length,273);assert.deepEqual(JSON.parse(read('probe/adaptive-rays.json')),rays);
  const scheduler=createReliefWavefront(rays,{epoch:1,maxQueries:8,maxDepth:32,minSpan:0.25});
  let index=0,totalQueries=0,gpuMs=0;
  for(;;){
    const batch=scheduler.take(2461);if(!batch.length)break;
    assert.deepEqual(JSON.parse(read(`probe/adaptive-ticket-${index}.json`)),batch);
    assert.ok(read(`probe/adaptive-input-${index}.bin`).equals(packReliefWavefront(batch,rays,bases)));
    const work=read(`probe/adaptive-work-${index}.bin`);checkReliefSplitChannels(work);
    for(let at=0;at<work.length;at+=96)assert.notEqual(work.readUInt32LE(at+64),1,'Canonical ray cannot use opaque graph');
    const timing=decodeReliefSplitTimestamps(read(`probe/adaptive-timestamps-${index}.bin`));
    assert.deepEqual(report.adaptive.batches[index],{queries:batch.length,gpuMs:timing});
    scheduler.complete(batch,decodeReliefWavefront(batch,work));
    totalQueries+=batch.length;gpuMs+=timing.total;index++;
  }
  assert.equal(report.adaptive.batches.length,index);
  const final=scheduler.snapshot();
  // Capture sorts the final detached snapshot for its coverage check.
  for(const ray of final)ray.leaves.sort((a,b)=>a.lo-b.lo);
  assert.ok(JSON.stringify(JSON.parse(read('probe/adaptive-final.json')))===JSON.stringify(final),'Final replay differs');
  for(const ray of final){
    assert.ok(ray.queries<=8&&ray.status!=='pending');
    const leaves=[...ray.leaves].sort((a,b)=>a.lo-b.lo);assert.equal(leaves[0].lo,ray.lo);assert.equal(leaves.at(-1).hi,ray.hi);
    for(let i=1;i<leaves.length;i++)assert.equal(leaves[i-1].hi,leaves[i].lo);
  }
  const result={rays:rays.length,batches:index,queries:totalQueries,clear:final.filter(r=>r.status==='clear').length,unknown:final.filter(r=>r.status==='unknown').length,gpuMs};
  for(const key of ['rays','queries','clear','unknown'])assert.equal(report.adaptive[key],result[key]);
  return result;
}
