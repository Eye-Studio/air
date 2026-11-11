import assert from 'node:assert/strict';

/** Same-device paired component timing. Inputs must remain immutable until the
 * returned readback completes; caller owns pipelines/bindings and error scope.
 */
export async function timeComputePair({device,roles,workgroups,dispatches=16,warm=16}){
  assert.ok(device.features.has('timestamp-query'));assert.deepEqual(Object.keys(roles),['baseline','candidate']);
  assert.ok(Array.isArray(workgroups)&&workgroups.length>=1&&workgroups.length<=3&&workgroups.every(v=>Number.isSafeInteger(v)&&v>0&&v<=device.limits.maxComputeWorkgroupsPerDimension));
  assert.ok(Number.isInteger(dispatches)&&dispatches>=1&&dispatches<=64&&Number.isInteger(warm)&&warm>=1&&warm<=64);
  const resources=[],own=r=>(resources.push(r),r),rows=[],order=['baseline','candidate','candidate','baseline','baseline','candidate'];
  try{
    const q=own(device.createQuerySet({type:'timestamp',count:96})),resolve=own(device.createBuffer({size:768,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC}));
    const read=own(device.createBuffer({size:768,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));device.queue.writeBuffer(read,0,new Uint8Array(768).fill(255));
    const encoder=device.createCommandEncoder();
    const run=(name,descriptor,count)=>{const r=roles[name],p=encoder.beginComputePass(descriptor);p.setPipeline(r.pipeline);r.groups.forEach((g,i)=>p.setBindGroup(i,g));for(let i=0;i<count;i++)p.dispatchWorkgroups(...workgroups);p.end();};
    for(const name of Object.keys(roles))run(name,{label:'warm-'+name},warm);
    for(const[cohort,role]of order.entries())for(let sample=0;sample<8;sample++){
      const index=rows.length;run(role,{label:`pair-${cohort}-${role}-${sample}`,timestampWrites:{querySet:q,beginningOfPassWriteIndex:index*2,endOfPassWriteIndex:index*2+1}},dispatches);
      rows.push({cohort,role,sample,begin:index*2,end:index*2+1});
    }
    encoder.resolveQuerySet(q,0,96,resolve,0);encoder.copyBufferToBuffer(resolve,0,read,0,768);device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);const raw=Buffer.from(read.getMappedRange().slice(0));read.unmap();const stats={};
    for(const role of Object.keys(roles)){
      const values=rows.filter(v=>v.role===role).map(v=>{const a=raw.readBigUInt64LE(v.begin*8),b=raw.readBigUInt64LE(v.end*8);assert.ok(b>a&&a!==0xffffffffffffffffn);return Number(b-a)/1e6/dispatches;}).sort((a,b)=>a-b);
      stats[role]={medianMs:(values[11]+values[12])/2,p95Ms:values[22],values};
    }
    return {raw,rows,stats,resourcesDestroyed:resources.length,dispatches,warm,method:'ABBAAB,8passes/cohort,16 warm dispatches per role; GPU timestamps in nanoseconds'};
  }finally{for(const r of resources.reverse())r.destroy();}
}
