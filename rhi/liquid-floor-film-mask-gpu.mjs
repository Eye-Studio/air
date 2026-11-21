const USAGE={COPY_SRC:4,COPY_DST:8,UNIFORM:64,STORAGE:128};
export const FLOOR_FILM_MASK_MAX_PARTICLES=8192;
export const FLOOR_FILM_MASK_POSITION_BYTES=FLOOR_FILM_MASK_MAX_PARTICLES*16;
export const FLOOR_FILM_MASK_BIT_WORDS=FLOOR_FILM_MASK_MAX_PARTICLES/32;
export const FLOOR_FILM_MASK_BIT_BYTES=FLOOR_FILM_MASK_BIT_WORDS*4;

/** Pack count/revision/maskCount for the standalone floor-film mask staging pass. */
export function packFloorFilmMaskParameters(count,revision,maskCount){
  if(!Number.isInteger(count)||count<0||count>FLOOR_FILM_MASK_MAX_PARTICLES){
    throw RangeError('floor film mask count invalid');
  }
  if(!Number.isInteger(revision)||revision<1||revision>0xffffffff){
    throw RangeError('floor film mask revision invalid');
  }
  if(!Number.isInteger(maskCount)||maskCount<0||maskCount>count){
    throw RangeError('floor film mask index count invalid');
  }
  const words=new Uint32Array(4);
  words.set([count,revision,maskCount,0]);
  return words;
}

/** Opt-in render-only staging owner. Never writes fluid/solver positions.
 *  Caller fences uniforms; consumers must reject when status[0] is set.
 *  Cap geometry removal is not implemented here. */
export async function createFloorFilmMaskGpu(device,source,options={}){
  if(typeof source!=='string'||!source.trim())throw TypeError('floor film mask WGSL required');
  const usage=Object.freeze({...options.bufferUsage??globalThis.GPUBufferUsage??USAGE});
  const compute=options.shaderStageCompute??globalThis.GPUShaderStage?.COMPUTE??4;
  const signal=options.signal;signal?.throwIfAborted();
  let positions,bits,dead=false,scopes=0;
  const owned=[];
  const destroy=()=>{if(dead)return;dead=true;for(const b of owned){try{b.destroy();}catch{}}};
  try{
    device.pushErrorScope('validation');scopes++;device.pushErrorScope('out-of-memory');scopes++;
    const layout=device.createBindGroupLayout({entries:Array.from({length:6},(_,binding)=>({binding,visibility:compute,
      buffer:{type:binding===0?'uniform':binding<3?'read-only-storage':'storage',
        minBindingSize:binding===0?16:binding===5?FLOOR_FILM_MASK_BIT_BYTES:16}}))});
    const module=device.createShaderModule({code:source});
    const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const jobs=['validateFloorFilmMask','stageFloorFilmMask'].map(entryPoint=>Promise.resolve().then(()=>
      device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint}})));
    jobs.forEach(job=>job.catch(()=>{}));
    positions=device.createBuffer({size:FLOOR_FILM_MASK_POSITION_BYTES,usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST});
    bits=device.createBuffer({size:FLOOR_FILM_MASK_BIT_BYTES,usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST});
    owned.push(positions,bits);
    scopes--;const allocation=device.popErrorScope();scopes--;const validation=device.popErrorScope();
    const results=await Promise.allSettled([...jobs,allocation,validation]);
    for(const r of results){if(r.status==='rejected')throw r.reason;}
    for(const r of results.slice(2)){if(r.value)throw Error(r.value.message);}
    signal?.throwIfAborted();const pipelines=results.slice(0,2).map(r=>r.value);
    if(device.lost)void device.lost.then(destroy);
    return Object.freeze({
      get positions(){if(dead)throw Error('floor film mask destroyed');return positions;},
      get exclusionBits(){if(dead)throw Error('floor film mask destroyed');return bits;},
      encode(encoder,{particles,indices,status,count,revision,maskCount}={}){
        if(dead)throw Error('floor film mask destroyed');
        const words=packFloorFilmMaskParameters(count,revision,maskCount);
        const inputs=[particles,indices,status];
        const sizes=[Math.max(16,count*16),Math.max(16,maskCount*4),16];
        if(new Set(inputs).size!==3||inputs.some((b,i)=>!b||b===positions||b===bits||!Number.isInteger(b.size)
          ||b.size<sizes[i]||!(b.usage&usage.STORAGE)))throw RangeError('floor film mask storage invalid');
        if(!encoder?.beginComputePass)throw TypeError('floor film mask encoder required');
        const uniform=device.createBuffer({size:16,usage:usage.UNIFORM,mappedAtCreation:true});
        try{
          new Uint32Array(uniform.getMappedRange()).set(words);uniform.unmap();
          const buffers=[uniform,...inputs,positions,bits];
          const bindingSizes=[16,...sizes,FLOOR_FILM_MASK_POSITION_BYTES,FLOOR_FILM_MASK_BIT_BYTES];
          const group=device.createBindGroup({layout,entries:buffers.map((buffer,binding)=>({binding,
            resource:{buffer,size:bindingSizes[binding]}}))});
          pipelines.forEach((pipeline,i)=>{
            const pass=encoder.beginComputePass({label:i===0?'validate floor film mask':'stage render-only floor film mask'});
            pass.setPipeline(pipeline);pass.setBindGroup(0,group);
            pass.dispatchWorkgroups(i===0?1:128);pass.end();
          });
          return Object.freeze({positions,exclusionBits:bits,uniforms:Object.freeze([uniform])});
        }catch(e){uniform.destroy();throw e;}
      },destroy,
    });
  }catch(e){while(scopes>0){scopes--;try{await device.popErrorScope();}catch{}}destroy();throw e;}
}
