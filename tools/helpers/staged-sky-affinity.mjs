import assert from 'node:assert/strict';
import {summarizeIndirectFieldError} from './indirect-field-error.mjs';

/** Two same-camera view rectangles with different Suns, not VR acceptance. */
export async function runStagedSkyAffinity({device,owners,inputs,frame,descriptor,scene,fields,save,track,queuePolicyFrames}){
  const width=512,height=320,targetWidth=1024,{up,north,origin}=scene.metadata;
  const rightSun=up.map((v,i)=>v*Math.sin(Math.PI/12)+north[i]*Math.cos(Math.PI/12));
  const descriptors=[descriptor,{...descriptor,sunDirection:rightSun}],baseFrames=[frame.slice(),frame.slice()];
  baseFrames[1].set(rightSun,40);baseFrames[1][2]=512;
  const args={renderOrigin:origin,maxDistance:32,sceneEntries:inputs.sceneEntries,geometry:inputs.geometry,views:inputs.views,
    width,height,targetWidth,targetHeight:height};
  const poison=inputs.buffer(new Uint16Array(targetWidth*height*4).fill(0x7e00),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
  const read=inputs.buffer(targetWidth*height*8,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),outputs={};
  const before={};
  for(const role of ['exact','field']){
    const owner=owners[role],encoder=device.createCommandEncoder();track(owner,encoder);
    encoder.copyBufferToTexture({buffer:poison,bytesPerRow:targetWidth*8},{texture:inputs.targets.get(9)},[targetWidth,height]);
    const callers=baseFrames.map(f=>f.slice());if(role==='field')queuePolicyFrames(callers);
    for(let i=0;i<2;i++)assert.equal(owner.encode({...args,encoder,uniforms:callers[i].subarray(0,124),descriptor:descriptors[i]}),true);
    before[role]=owner.status();
    if(role==='field'){assert.deepEqual(callers.map(f=>f[43]),[72,72]);assert.equal(before.field.consumer.busySlots,2);
      assert.equal(before.field.producer.liveTickets,2);assert.equal(before.field.producer.geometryBuilds,1);assert.equal(before.field.producer.reuses,1);}
    for(const caller of callers)caller.fill(0);
    encoder.copyTextureToBuffer({texture:inputs.targets.get(9)},{buffer:read,bytesPerRow:targetWidth*8},[targetWidth,height]);
    device.queue.submit([encoder.finish()]);const done=owner.afterSubmit(encoder);track(null,null);
    if(role==='field')assert.equal(owner.afterSubmit(encoder),done,'Repeated submit must return the real in-flight fence');
    await done;await read.mapAsync(GPUMapMode.READ);
    try{outputs[role]=Buffer.from(read.getMappedRange().slice(0));}finally{read.unmap();}
    await save(role+'-two-views.bin',outputs[role]);
  }
  const crops=(bytes,eye,bpp)=>{const crop=Buffer.alloc(width*height*bpp);for(let y=0;y<height;y++)bytes.copy(crop,y*width*bpp,(y*targetWidth+eye*width)*bpp,(y*targetWidth+(eye+1)*width)*bpp);return crop;};
  const accuracy=[];
  for(let eye=0;eye<2;eye++){
    const exact=crops(outputs.exact,eye,8),field=crops(outputs.field,eye,8);
    await save('exact-eye-'+eye+'.bin',exact);await save('field-eye-'+eye+'.bin',field);
    const result=summarizeIndirectFieldError(exact,field,inputs.material);assert.equal(result.passed,true,JSON.stringify(result));accuracy.push(result);
    await save('eye-'+eye+'-frame.bin',baseFrames[eye]);await save('eye-'+eye+'-descriptor.json',descriptors[eye]);
  }
  assert.notDeepEqual(crops(outputs.exact,0,8),crops(outputs.exact,1,8),'Different Sun controls must change exact radiance');
  assert.equal(fields.length,2);const tables=[];
  for(let eye=0;eye<2;eye++){
    const tableRead=inputs.buffer(64*32*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),encoder=device.createCommandEncoder();
    encoder.copyTextureToBuffer({texture:fields[eye]},{buffer:tableRead,bytesPerRow:64*16},[64,32]);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
    await tableRead.mapAsync(GPUMapMode.READ);let bytes;try{bytes=Buffer.from(tableRead.getMappedRange().slice(0));}finally{tableRead.unmap();}
    for(let i=0;i<64*32;i++){for(let c=0;c<3;c++)assert.ok(Number.isFinite(bytes.readFloatLE(i*16+c*4))&&bytes.readFloatLE(i*16+c*4)>=0);assert.equal(bytes.readFloatLE(i*16+12),1);}
    tables.push(bytes);await save('eye-'+eye+'-table.bin',bytes);
  }
  assert.notDeepEqual(tables[0],tables[1],'Changed Sun must produce fresh radiance, not reuse a stale table');
  const statuses={};for(const [role,owner] of Object.entries(owners)){await owner.dispose();statuses[role]=owner.status();}
  return{executionPassed:true,accuracyPassed:true,mode:'affinity',width,height,targetWidth,before,statuses,accuracy,
    callerMutation:[72,72],callerClearedBeforeSubmit:true,sameSubmitPromise:true,
    scope:'Actual same-encoder two-view/Sun field affinity, 124F32 producer/consumer snapshots with caller mutation and clear-before-submit. Retained real primary camera, experimental32m policy; not ordinary browser, native or VR acceptance.'};
}
