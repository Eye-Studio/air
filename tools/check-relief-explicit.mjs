import assert from 'node:assert/strict';
import {createReliefWavefront} from './relief-wavefront.mjs';
import {packReliefWavefront,decodeReliefWavefront} from './relief-wavefront-packet.mjs';
import {checkReliefSplitChannels} from './relief-split-check.mjs';
/** Independent artifact replay: does not turn finite scalar samples into a
 * universal source/GPU certificate or workload timings into full-frame FPS.
 */
export function checkReliefExplicit(read){
  const json=n=>JSON.parse(read(n)),report=json('report.json'),rays=json('adaptive-rays.json'),final=json('adaptive-final.json');
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.resourcesDestroyed,11);
  assert.equal(report.explicitLatitude,true);assert.equal(report.asinUnion,false);assert.equal(report.asinPartition,false);assert.equal(rays.length,273);
  const scheduler=createReliefWavefront(rays,{epoch:1});let queries=0;
  for(let i=0;i<report.adaptive.batches.length;i++){
    const ticket=json('adaptive-ticket-'+i+'.json'),expected=scheduler.take(2461);assert.deepEqual(ticket,expected);
    const input=read('adaptive-input-'+i+'.bin');assert.equal(input.length,ticket.length*96);
    const bases=[48,52,56,60].map(k=>input.readUInt32LE(k));
    assert.ok(input.equals(packReliefWavefront(expected,rays,bases)));
    const work=read('adaptive-work-'+i+'.bin');checkReliefSplitChannels(work);
    const results=decodeReliefWavefront(expected,work);
    scheduler.complete(expected,results);queries+=expected.length;
  }
  assert.deepEqual(scheduler.take(2461),[]);const actual=scheduler.snapshot();
  for(const s of actual){s.leaves.sort((a,b)=>a.lo-b.lo);assert.equal(s.status,'clear');assert.equal(s.leaves[0].lo,s.lo);assert.equal(s.leaves.at(-1).hi,s.hi);for(let k=1;k<s.leaves.length;k++)assert.equal(s.leaves[k-1].hi,s.leaves[k].lo);}
  assert.deepEqual(actual,final);assert.equal(queries,report.adaptive.queries);
  const scalar=read('explicit-scalar.bin'),bounds=read('work-0.bin');assert.equal(scalar.length,2461*96);assert.equal(bounds.length,scalar.length);
  let enclosed=0;for(let batch=0;batch<5;batch++){
    const current=read('work-'+batch+'.bin');checkReliefSplitChannels(current);assert.ok(current.equals(bounds));
    let batchEnclosed=0;for(let i=0;i<2461;i++){
    assert.equal(scalar.readUInt32LE(i*96+80),0x5343414c);
    for(let k=0;k<5;k++){const value=scalar.readFloatLE(i*96+k*4);assert.ok(Number.isFinite(value));
      if(current.readUInt32LE(i*96+64)){assert.ok(value>=current.readFloatLE(i*96)&&value<=current.readFloatLE(i*96+4));batchEnclosed++;}}
    }
    assert.equal(batchEnclosed,report.explicitScalar.enclosed);if(batch===0)enclosed=batchEnclosed;
  }
  assert.equal(enclosed,report.explicitScalar.enclosed);
  return {rays:rays.length,queries,enclosed,clear:actual.length};
}
