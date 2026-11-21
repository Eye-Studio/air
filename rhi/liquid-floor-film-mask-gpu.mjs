import { packComponentCapParameters, COMPONENT_CAP_BYTES } from './liquid-component-caps-gpu.mjs';
import { COMPONENT_TAG_BYTES } from './liquid-component-tags-gpu.mjs';

const USAGE={COPY_SRC:4,COPY_DST:8,UNIFORM:64,STORAGE:128};
export const FLOOR_FILM_MASK_MAX_PARTICLES=8192;
export const FLOOR_FILM_MASK_POSITION_BYTES=FLOOR_FILM_MASK_MAX_PARTICLES*16;
export const FLOOR_FILM_MASK_BIT_WORDS=FLOOR_FILM_MASK_MAX_PARTICLES/32;
export const FLOOR_FILM_MASK_BIT_BYTES=FLOOR_FILM_MASK_BIT_WORDS*4;
export const FLOOR_FILM_PARTICLE_INDEX_BYTES=FLOOR_FILM_MASK_MAX_PARTICLES*4;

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

/** Seed fail-closed post-mask cap admission status: [0,count,revision,0]. */
export function packFloorFilmCapAdmissionStatus(count,revision){
  if(!Number.isInteger(count)||count<0||count>FLOOR_FILM_MASK_MAX_PARTICLES){
    throw RangeError('floor film cap admission count invalid');
  }
  if(!Number.isInteger(revision)||revision<1||revision>0xffffffff){
    throw RangeError('floor film cap admission revision invalid');
  }
  const words=new Uint32Array(4);
  words.set([0,count,revision,0]);
  return words;
}

/** QA-only coarse+cap film stage: authenticated mask then dual-exclusion tags/caps.
 *  Owns identity particle-index map, staged outputs, and post-mask cap admission
 *  status for joint. Never joint-commits. */
export async function createFloorFilmCoarseCapStageGpu(device,sources,options={}){
  if(typeof sources?.mask!=='string'||!sources.mask.trim())throw TypeError('floor film mask WGSL required');
  if(typeof sources?.tags!=='string'||!sources.tags.trim())throw TypeError('component tags WGSL required');
  if(typeof sources?.caps!=='string'||!sources.caps.trim())throw TypeError('component caps WGSL required');
  const capParameters=Object.freeze({...options.capParameters});
  packComponentCapParameters(capParameters,0);
  const usage=Object.freeze({...options.bufferUsage??globalThis.GPUBufferUsage??USAGE});
  const compute=options.shaderStageCompute??globalThis.GPUShaderStage?.COMPUTE??4;
  const signal=options.signal;signal?.throwIfAborted();
  let mask,indices,tagged,candidate,admissionStatus,dead=false,scopes=0;
  const owned=[];
  const destroy=()=>{if(dead)return;dead=true;for(const b of owned){try{b.destroy();}catch{}}mask?.destroy();};
  try{
    mask=await createFloorFilmMaskGpu(device,sources.mask,{bufferUsage:usage,shaderStageCompute:compute,signal});
    device.pushErrorScope('validation');scopes++;device.pushErrorScope('out-of-memory');scopes++;
    const tagLayout=device.createBindGroupLayout({entries:Array.from({length:8},(_,binding)=>({binding,visibility:compute,
      buffer:{type:binding===0?'uniform':binding===1||binding===2||binding===5||binding===6?'read-only-storage':'storage',
        minBindingSize:binding===0?16:binding===5?FLOOR_FILM_MASK_BIT_BYTES:binding===6?FLOOR_FILM_PARTICLE_INDEX_BYTES:16}}))});
    const capLayout=device.createBindGroupLayout({entries:Array.from({length:8},(_,binding)=>({binding,visibility:compute,
      buffer:{type:binding===0?'uniform':binding===1||binding===4||binding===5?'read-only-storage':'storage',
        minBindingSize:binding===0?32:binding===4?FLOOR_FILM_MASK_BIT_BYTES:binding===5?FLOOR_FILM_PARTICLE_INDEX_BYTES:16}}))});
    const tagModule=device.createShaderModule({code:sources.tags});
    const capModule=device.createShaderModule({code:sources.caps});
    const tagPipeLayout=device.createPipelineLayout({bindGroupLayouts:[tagLayout]});
    const capPipeLayout=device.createPipelineLayout({bindGroupLayouts:[capLayout]});
    const tagJobs=['validateComponentTagsWithFilm','copyComponentTagsWithFilm'].map(entryPoint=>Promise.resolve().then(()=>
      device.createComputePipelineAsync({layout:tagPipeLayout,compute:{module:tagModule,entryPoint}})));
    const capJobs=['prepareComponentCapsWithFilm','buildComponentCapsWithFilm','finalizeComponentCapsWithFilm'].map(entryPoint=>
      Promise.resolve().then(()=>device.createComputePipelineAsync({layout:capPipeLayout,compute:{module:capModule,entryPoint}})));
    [...tagJobs,...capJobs].forEach(job=>job.catch(()=>{}));
    indices=device.createBuffer({size:FLOOR_FILM_PARTICLE_INDEX_BYTES,usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST,mappedAtCreation:true});
    try{
      const map=new Uint32Array(indices.getMappedRange());
      for(let i=0;i<FLOOR_FILM_MASK_MAX_PARTICLES;i++)map[i]=i;
      indices.unmap();
    }catch(e){try{indices.destroy();}catch{}throw e;}
    tagged=device.createBuffer({size:COMPONENT_TAG_BYTES,usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST});
    candidate=device.createBuffer({size:COMPONENT_CAP_BYTES,usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST});
    admissionStatus=device.createBuffer({size:16,usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST});
    owned.push(indices,tagged,candidate,admissionStatus);
    scopes--;const allocation=device.popErrorScope();scopes--;const validation=device.popErrorScope();
    const results=await Promise.allSettled([...tagJobs,...capJobs,allocation,validation]);
    for(const r of results){if(r.status==='rejected')throw r.reason;}
    for(const r of results.slice(5)){if(r.value)throw Error(r.value.message);}
    signal?.throwIfAborted();
    const tagPipelines=results.slice(0,2).map(r=>r.value);
    const capPipelines=results.slice(2,5).map(r=>r.value);
    if(device.lost)void device.lost.then(destroy);
    return Object.freeze({
      get positions(){if(dead)throw Error('floor film coarse/cap stage destroyed');return tagged;},
      get exclusionBits(){if(dead)throw Error('floor film coarse/cap stage destroyed');return mask.exclusionBits;},
      get candidate(){if(dead)throw Error('floor film coarse/cap stage destroyed');return candidate;},
      get particleIndices(){if(dead)throw Error('floor film coarse/cap stage destroyed');return indices;},
      get admissionStatus(){if(dead)throw Error('floor film coarse/cap stage destroyed');return admissionStatus;},
      encodeMaskTags(encoder,{particles,components,isolationStatus,filmIndices,filmStatus,count,revision,maskCount}={}){
        if(dead)throw Error('floor film coarse/cap stage destroyed');
        if(!Number.isInteger(count)||count<0||count>FLOOR_FILM_MASK_MAX_PARTICLES){
          throw RangeError('floor film coarse/cap count invalid');
        }
        if(!Number.isInteger(revision)||revision<1||revision>0xffffffff){
          throw RangeError('floor film coarse/cap revision invalid');
        }
        if(!filmIndices||!filmStatus||!components||!isolationStatus||!particles){
          throw RangeError('floor film coarse/cap mapping or film inputs absent');
        }
        if(!encoder?.beginComputePass)throw TypeError('floor film coarse/cap encoder required');
        const masked=mask.encode(encoder,{particles,indices:filmIndices,status:filmStatus,count,revision,maskCount});
        const uniforms=[...masked.uniforms];
        try{
          const tagUniform=device.createBuffer({size:16,usage:usage.UNIFORM,mappedAtCreation:true});
          new Uint32Array(tagUniform.getMappedRange()).set([count,revision,0,0]);tagUniform.unmap();
          uniforms.push(tagUniform);
          const tagSizes=[16,Math.max(16,count*16),COMPONENT_CAP_BYTES,16,COMPONENT_TAG_BYTES,
            FLOOR_FILM_MASK_BIT_BYTES,FLOOR_FILM_PARTICLE_INDEX_BYTES,16];
          const tagBuffers=[tagUniform,particles,components,isolationStatus,tagged,mask.exclusionBits,indices,filmStatus];
          if(new Set(tagBuffers).size!==tagBuffers.length)throw RangeError('floor film tag storage invalid');
          const tagGroup=device.createBindGroup({layout:tagLayout,entries:tagBuffers.map((buffer,binding)=>({binding,
            resource:{buffer,size:tagSizes[binding]}}))});
          tagPipelines.forEach((pipeline,i)=>{
            const pass=encoder.beginComputePass({label:i===0?'validate component tags with film':'copy render-only tags with film'});
            pass.setPipeline(pipeline);pass.setBindGroup(0,tagGroup);
            pass.dispatchWorkgroups(i===0?1:128);pass.end();
          });
          return Object.freeze({
            positions:tagged,exclusionBits:mask.exclusionBits,particleIndices:indices,
            maskPositions:masked.positions,count,revision,filmStatus,components,isolationStatus,
            committed:false,uniforms:Object.freeze(uniforms),
          });
        }catch(e){
          for(const u of uniforms){try{u.destroy();}catch{}}
          throw e;
        }
      },
      encodeCaps(encoder,{components,isolationStatus,filmStatus,count,revision}={}){
        if(dead)throw Error('floor film coarse/cap stage destroyed');
        if(!Number.isInteger(count)||count<0||count>FLOOR_FILM_MASK_MAX_PARTICLES){
          throw RangeError('floor film coarse/cap count invalid');
        }
        if(!Number.isInteger(revision)||revision<1||revision>0xffffffff){
          throw RangeError('floor film coarse/cap revision invalid');
        }
        if(!components||!isolationStatus||!filmStatus){
          throw RangeError('floor film coarse/cap mapping or film inputs absent');
        }
        if(!encoder?.beginComputePass)throw TypeError('floor film coarse/cap encoder required');
        const capWords=packComponentCapParameters(capParameters,count);
        capWords[1]=revision>>>0;
        const admissionWords=packFloorFilmCapAdmissionStatus(count,revision);
        const capUniform=device.createBuffer({size:32,usage:usage.UNIFORM,mappedAtCreation:true});
        const admissionSeed=device.createBuffer({size:16,usage:usage.COPY_SRC,mappedAtCreation:true});
        try{
          new Uint32Array(capUniform.getMappedRange()).set(capWords);capUniform.unmap();
          new Uint32Array(admissionSeed.getMappedRange()).set(admissionWords);admissionSeed.unmap();
          // Same-encoder seed before prepare; finalize publishes eligible into [3].
          encoder.copyBufferToBuffer(admissionSeed,0,admissionStatus,0,16);
          const capSizes=[32,COMPONENT_CAP_BYTES,16,COMPONENT_CAP_BYTES,FLOOR_FILM_MASK_BIT_BYTES,
            FLOOR_FILM_PARTICLE_INDEX_BYTES,16,16];
          const capBuffers=[capUniform,components,isolationStatus,candidate,mask.exclusionBits,indices,filmStatus,
            admissionStatus];
          if(new Set(capBuffers).size!==capBuffers.length)throw RangeError('floor film cap storage invalid');
          const capGroup=device.createBindGroup({layout:capLayout,entries:capBuffers.map((buffer,binding)=>({binding,
            resource:{buffer,size:capSizes[binding]}}))});
          capPipelines.forEach((pipeline,i)=>{
            const pass=encoder.beginComputePass({label:pipeline.label??'component cap geometry with film'});
            pass.setPipeline(pipeline);pass.setBindGroup(0,capGroup);
            pass.dispatchWorkgroups(i===1?129:1);pass.end();
          });
          return Object.freeze({
            candidate,admissionStatus,committed:false,
            uniforms:Object.freeze([capUniform,admissionSeed]),
          });
        }catch(e){
          try{capUniform.destroy();}catch{/* rollback */}
          try{admissionSeed.destroy();}catch{/* rollback */}
          throw e;
        }
      },
      /** Convenience full stage encode (mask+tags+caps). Prefer split encode around coarse field. */
      encode(encoder,args={}){
        const tagged=this.encodeMaskTags(encoder,args);
        try{
          const caps=this.encodeCaps(encoder,{
            components:args.components,isolationStatus:args.isolationStatus,filmStatus:args.filmStatus,
            count:args.count,revision:args.revision});
          return Object.freeze({
            positions:tagged.positions,exclusionBits:tagged.exclusionBits,candidate:caps.candidate,
            admissionStatus:caps.admissionStatus,particleIndices:tagged.particleIndices,
            maskPositions:tagged.maskPositions,
            committed:false,uniforms:Object.freeze([...tagged.uniforms,...caps.uniforms]),
          });
        }catch(e){
          for(const u of tagged.uniforms){try{u.destroy();}catch{}}
          throw e;
        }
      },destroy,
    });
  }catch(e){while(scopes>0){scopes--;try{await device.popErrorScope();}catch{}}destroy();throw e;}
}
