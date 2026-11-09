import {computeSunLensTransmission} from '../engine/render/sun-lens-transmission.mjs';

export function createSunLensTransmissionOwner(device,layout){
 const slots=[];let closed=false;
 return {
  prepare(slot,input){
   if(closed)throw Error('Sun lens owner closed');
   if(!Number.isInteger(slot)||slot<0||slot>63)throw RangeError('Sun lens view slot required');
   const packet=computeSunLensTransmission(input);
   let entry=slots[slot];
   if(!entry){
    const buffer=device.createBuffer({label:'sun-lens-transmission',size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    try{entry={buffer,group:device.createBindGroup({layout,entries:[{binding:0,resource:{buffer}}]})};slots[slot]=entry;}
    catch(error){buffer.destroy();throw error;}
   }
   device.queue.writeBuffer(entry.buffer,0,packet);
   return entry.group;
  },
  dispose(){if(closed)return;closed=true;for(const entry of slots)entry?.buffer.destroy();slots.length=0;},
 };
}
