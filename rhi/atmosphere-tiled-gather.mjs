import {atmosphereQueryTiles} from './atmosphere-query-tiles.mjs';

/** OFF diagnostic encoder: ordered copies separate batches; no visibility results. */
export function createAtmosphereTiledGather({device,width,height,capacity,maxRequestsPerPixel,
  captureTileIndex=0,usage=globalThis.GPUBufferUsage}={}) {
  const plan=atmosphereQueryTiles({width,height,capacity,maxRequestsPerPixel});
  if(!Number.isInteger(captureTileIndex)||captureTileIndex<0||captureTileIndex>=plan.count)throw RangeError('Invalid capture tile');
  if(!device?.createBuffer||!device?.queue?.writeBuffer)throw TypeError('GPU device required');
  for(const key of ['maxStorageBufferBindingSize','maxBufferSize'])
    if(!Number.isSafeInteger(device.limits?.[key])||device.limits[key]<plan.bufferBytes)
      throw RangeError('Tiled gather exceeds GPU limits');
  const headersBytes=plan.count*32;
  if(headersBytes>device.limits.maxBufferSize)throw RangeError('Tiled headers exceed GPU limit');
  const owned=[];
  const allocate=(label,size,flags)=>{
    const buffer=device.createBuffer({label,size,usage:flags});owned.push(buffer);return buffer;
  };
  let requests,headers,counters,records,state='idle',epoch=0;
  try{
    requests=allocate('qa-tiled-atmosphere-requests',plan.bufferBytes,usage.STORAGE|usage.COPY_DST|usage.COPY_SRC);
    headers=allocate('qa-tiled-atmosphere-headers',headersBytes,usage.COPY_DST|usage.COPY_SRC);
    counters=allocate('qa-tiled-atmosphere-counters',headersBytes,usage.COPY_DST|usage.MAP_READ);
    records=allocate('qa-tiled-atmosphere-first-records',capacity*64,usage.COPY_DST|usage.MAP_READ);
  }catch(error){for(const buffer of owned.reverse())buffer.destroy();throw error;}
  return {
    plan,requests,counters,records,
    arm(nextEpoch){
      if(state!=='idle')throw Error('Tiled gather is not idle');
      if(!Number.isInteger(nextEpoch)||nextEpoch<=epoch||nextEpoch>0xffffffff)throw RangeError('Increasing u32 epoch required');
      const data=new Uint32Array(plan.count*8);let index=0;
      for(const tile of plan){data.set([0,0,nextEpoch,0,tile.x,tile.y,tile.width,tile.height],index*8);index++;}
      device.queue.writeBuffer(headers,0,data);epoch=nextEpoch;state='armed';
    },
    encode({encoder,pipeline,sceneGroup,outputGroup,gatherGroup,afterTile}){
      if(state!=='armed')throw Error('Tiled gather must be armed');
      state='encoding';let index=0;
      try{
        for(const tile of plan){
          encoder.copyBufferToBuffer(headers,index*32,requests,0,32);
          const pass=encoder.beginComputePass({label:'qa-atmosphere-tile-'+index});
          try{pass.setPipeline(pipeline);pass.setBindGroup(0,sceneGroup);pass.setBindGroup(1,outputGroup);
            pass.setBindGroup(2,gatherGroup);pass.dispatchWorkgroups(...tile.workgroups);
          }finally{pass.end();}
          afterTile?.({encoder,index,tile,requests,capacity});
          encoder.copyBufferToBuffer(requests,0,counters,index*32,32);
          if(index===captureTileIndex)encoder.copyBufferToBuffer(requests,32,records,0,capacity*64);
          index++;
        }
        state='encoded';
      }catch(error){state='failed';throw error;}
    },
    submitted(){if(state!=='encoded')throw Error('No encoded tiled gather');state='submitted';},
    complete(){if(state!=='submitted')throw Error('Tiled gather is not submitted');state='idle';},
    // Caller must fence all submissions before disposal, including failed captures.
    dispose(){if(state==='disposed')return;
      if(state==='submitted'||state==='encoding')throw Error('Tiled gather must be fenced before disposal');
      state='disposed';for(const buffer of owned.reverse())buffer.destroy();},
    status(){return {state,epoch};},
  };
}
