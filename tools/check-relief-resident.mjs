import assert from 'node:assert/strict';
export function checkReliefResident(read,reference){
  const report=JSON.parse(read('report.json'));assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.resourcesDestroyed,11);
  const referenceReport=JSON.parse(reference('report.json')),batches=[];let offset=0,queries=0;
  for(let i=0;i<referenceReport.adaptive.batches.length;i++){
    const input=reference('adaptive-input-'+i+'.bin'),expected=reference('adaptive-work-'+i+'.bin');assert.ok(input.length>0&&input.length%96===0);assert.equal(expected.length,input.length);
    offset=Math.ceil(offset/256)*256;batches.push({offset,expected});offset+=input.length;queries+=input.length/96;
  }
  const times=[];for(let i=0;i<report.samples.length;i++){
    const work=read('work-'+i+'.bin'),ticks=read('ticks-'+i+'.bin');assert.equal(work.length,Math.ceil(offset/256)*256);assert.equal(ticks.length,16);
    for(const b of batches)assert.ok(work.subarray(b.offset,b.offset+b.expected.length).equals(b.expected));
    const start=ticks.readBigUInt64LE(0),end=ticks.readBigUInt64LE(8);assert.ok(end>=start);
    const ms=Number(end-start)/1e6;assert.equal(ms,report.samples[i].gpuMs);assert.equal(report.samples[i].queries,queries);assert.equal(report.samples[i].dispatches,batches.length*5);times.push(ms);
  }
  return {samples:times.length,queries,dispatches:batches.length*5,times};
}
