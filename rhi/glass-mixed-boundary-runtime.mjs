import { createLiquidFloorBoundaryGpu } from './liquid-floor-boundary-gpu.mjs';
import { createLiquidMixedBoundaryGpu } from './liquid-mixed-boundary-gpu.mjs';

const USAGE={COPY_SRC:4,COPY_DST:8,STORAGE:128};

/** Stage shared authored quadrature. Retirement is independent of renderer frame cadence. */
export async function createGlassMixedBoundaryRuntime(device, scene, quadrature, sources, options={}) {
  const usage=Object.freeze({...options.bufferUsage??globalThis.GPUBufferUsage??USAGE});
  const shared={bufferUsage:usage,shaderStageCompute:options.shaderStageCompute};
  const resources=new Set();let floor,mixed,bodyPositions,bodyVolumes,dead=false,disposal=null;
  const retire=async()=>{
    const captured=Array.from(resources);
    await device.queue.onSubmittedWorkDone();
    const errors=[];
    for(const b of captured){if(!resources.has(b))continue;try{b.destroy();resources.delete(b);}catch(error){errors.push(error);}}
    if(errors.length)throw new AggregateError(errors,'mixed runtime temporary retirement');
  };
  const dispose=()=>{
    dead=true;
    if(!disposal)disposal=retire().then(()=>{
      const errors=[];
      for(const b of [floor,mixed,bodyPositions,bodyVolumes]){try{b?.destroy();}catch(error){errors.push(error);}}
      if(errors.length)throw new AggregateError(errors,'mixed runtime disposal');
    }).catch(error=>{disposal=null;throw error;});
    return disposal;
  };
  try{
    const config=scene.mixedBoundary;
    floor=await createLiquidFloorBoundaryGpu(device,sources.floorBoundary,{...shared,
      fluidCapacity:scene.count,spacing:config.spacing,floorY:scene.floorY,sampleCapacity:config.floorCapacity});
    mixed=await createLiquidMixedBoundaryGpu(device,sources.boundaryCounts,{...shared,
      bodyCount:quadrature.sampleCount,floorCapacity:config.floorCapacity});
    bodyPositions=device.createBuffer({label:'authored glass quadrature positions',size:quadrature.positions.byteLength,
      usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST});
    bodyVolumes=device.createBuffer({label:'authored glass quadrature volumes',size:quadrature.volumes.byteLength,
      usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST});
    device.queue.writeBuffer(bodyPositions,0,quadrature.positions);device.queue.writeBuffer(bodyVolumes,0,quadrature.volumes);
    return Object.freeze({
      get status(){if(dead)throw Error('mixed boundary runtime disposed');return floor.status;},
      get selectionCounter(){if(dead)throw Error('mixed boundary runtime disposed');return floor.selectionCounter;},
      stage(positions,count){
        if(dead)throw Error('mixed boundary runtime disposed');
        const encoder=device.createCommandEncoder({label:'ordinary glass floor quadrature'});
        const temporary=[];let boundary;
        try{
          const staged=floor.encode(encoder,positions,count);temporary.push(...staged.uniforms);
          boundary=mixed.encode(encoder,{bodyPositions,bodyVolumes,floorPositions:floor.positions,
            floorVolumes:floor.volumes,floorStatus:floor.status,countF:count});temporary.push(...boundary.resources);
          const commands=encoder.finish();
          // Retain before submission: a synchronous submit/fence failure must not free in-use buffers.
          temporary.forEach(b=>resources.add(b));
          device.queue.submit([commands]);
          return boundary;
        }catch(error){
          const errors=[error];
          for(const b of temporary){if(resources.has(b))continue;try{b.destroy();}catch(e){errors.push(e);}}
          if(errors.length>1)throw new AggregateError(errors,'mixed staging cleanup',{cause:error});
          throw error;
        }
      },
      retire,
      dispose,
    });
  }catch(error){
    try{await dispose();}catch{
      try{Object.defineProperty(error,'retireResources',{value:dispose,configurable:true});}
      catch{error=new Error(error?.message??String(error),{cause:error});
        Object.defineProperty(error,'retireResources',{value:dispose,configurable:true});}
    }
    throw error;
  }
}
