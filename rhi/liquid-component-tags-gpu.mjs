const USAGE={COPY_SRC:4,COPY_DST:8,UNIFORM:64,STORAGE:128};
export const COMPONENT_TAG_BYTES=8192*16;
export async function createComponentTagsGpu(device,source,options={}){
  if(typeof source!=='string'||!source.trim())throw TypeError('component tag WGSL required');
  const usage=Object.freeze({...options.bufferUsage??globalThis.GPUBufferUsage??USAGE});
  const compute=options.shaderStageCompute??globalThis.GPUShaderStage?.COMPUTE??4;
  const signal=options.signal;signal?.throwIfAborted();
  let output,dead=false,scopes=0;
  const destroy=()=>{if(dead)return;dead=true;try{output?.destroy();}catch{}};
  try{
    device.pushErrorScope('validation');scopes++;device.pushErrorScope('out-of-memory');scopes++;
    const layout=device.createBindGroupLayout({entries:Array.from({length:5},(_,binding)=>({binding,visibility:compute,
      buffer:{type:binding===0?'uniform':binding<3?'read-only-storage':'storage',minBindingSize:16}}))});
    const module=device.createShaderModule({code:source});
    const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const jobs=['validateComponentTags','copyComponentTags'].map(entryPoint=>Promise.resolve().then(()=>
      device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint}})));
    jobs.forEach(job=>job.catch(()=>{}));
    output=device.createBuffer({size:COMPONENT_TAG_BYTES,usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST});
    scopes--;const allocation=device.popErrorScope();scopes--;const validation=device.popErrorScope();
    const results=await Promise.allSettled([...jobs,allocation,validation]);
    for(const r of results){if(r.status==='rejected')throw r.reason;}
    for(const r of results.slice(2)){if(r.value)throw Error(r.value.message);}
    signal?.throwIfAborted();const pipelines=results.slice(0,2).map(r=>r.value);
    if(device.lost)void device.lost.then(destroy);
    return Object.freeze({get positions(){if(dead)throw Error('component tags destroyed');return output;},
      encode(encoder,{positions,components,status,count}={}){
        if(dead)throw Error('component tags destroyed');
        if(!Number.isInteger(count)||count<0||count>8192)throw RangeError('component tag count invalid');
        const inputs=[positions,components,status],sizes=[Math.max(16,count*16),8194*16,16];
        if(new Set(inputs).size!==3||inputs.some((b,i)=>!b||b===output||!Number.isInteger(b.size)
          ||b.size<sizes[i]||!(b.usage&usage.STORAGE)))throw RangeError('component tag storage invalid');
        if(!encoder?.beginComputePass)throw TypeError('component tag encoder required');
        const uniform=device.createBuffer({size:16,usage:usage.UNIFORM,mappedAtCreation:true});
        try{
          new Uint32Array(uniform.getMappedRange()).set([count,0,0,0]);uniform.unmap();
          const group=device.createBindGroup({layout,entries:[uniform,...inputs,output].map((buffer,binding)=>({binding,
            resource:{buffer,size:[16,...sizes,COMPONENT_TAG_BYTES][binding]}}))});
          pipelines.forEach((pipeline,i)=>{const pass=encoder.beginComputePass({label:i===0?'validate component tags':'copy render-only component tags'});
            pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(i===0?1:128);pass.end();});
          return Object.freeze({positions:output,uniforms:Object.freeze([uniform])});
        }catch(e){uniform.destroy();throw e;}
      },destroy,
    });
  }catch(e){while(scopes>0){scopes--;try{await device.popErrorScope();}catch{}}destroy();throw e;}
}
