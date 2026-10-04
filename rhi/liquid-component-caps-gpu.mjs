const USAGE={COPY_SRC:4,COPY_DST:8,UNIFORM:64,STORAGE:128};
export const COMPONENT_CAP_BYTES=8194*16;

export function packComponentCapParameters({floorY,volumeM3,freeRadiusM,influenceM}={},count){
  if(!Number.isInteger(count)||count<0||count>8192)throw RangeError('component cap count invalid');
  const values=[floorY,volumeM3,freeRadiusM,influenceM].map(Math.fround);
  if(!values.every(Number.isFinite)||Math.abs(values[0])>4096
    ||!(values[1]>=1e-18&&values[1]<=.5)||!(values[2]>0&&values[2]<=.5)
    ||!(values[3]>values[2]&&values[3]<=1)
    ||Math.abs((4*Math.PI/3)*values[2]**3/values[1]-1)>2e-5){
    throw RangeError('component cap metrics invalid');
  }
  const words=new Uint32Array(8);words[0]=count;
  new Float32Array(words.buffer).set(values,4);return words;
}

/** Candidate only: consumers must gate on the mutated producer status and fence resources. */
export async function createComponentCapsGpu(device,source,options={}){
  const parameters=Object.freeze({...options});packComponentCapParameters(parameters,0);
  if(typeof source!=='string'||!source.trim())throw TypeError('component cap WGSL required');
  const usage=Object.freeze({...options.bufferUsage??globalThis.GPUBufferUsage??USAGE});
  const compute=options.shaderStageCompute??globalThis.GPUShaderStage?.COMPUTE??4;
  const signal=options.signal;signal?.throwIfAborted();
  let output,dead=false,scopes=0;
  const destroy=()=>{if(dead)return;dead=true;try{output?.destroy();}catch{}};
  try{
    device.pushErrorScope('validation');scopes++;device.pushErrorScope('out-of-memory');scopes++;
    const layout=device.createBindGroupLayout({entries:Array.from({length:4},(_,binding)=>({binding,visibility:compute,
      buffer:{type:binding===0?'uniform':binding===1?'read-only-storage':'storage',minBindingSize:binding===0?32:16}}))});
    const module=device.createShaderModule({code:source});
    const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const jobs=['prepareComponentCaps','buildComponentCaps','finalizeComponentCaps'].map(entryPoint=>Promise.resolve().then(()=>
      device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint}})));
    jobs.forEach(job=>job.catch(()=>{}));
    output=device.createBuffer({size:COMPONENT_CAP_BYTES,usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST});
    scopes--;const allocation=device.popErrorScope();scopes--;const validation=device.popErrorScope();
    const results=await Promise.allSettled([...jobs,allocation,validation]);
    for(const r of results){if(r.status==='rejected')throw r.reason;}
    for(const r of results.slice(3)){if(r.value)throw Error(r.value.message);}
    signal?.throwIfAborted();const pipelines=results.slice(0,3).map(r=>r.value);
    if(device.lost)void device.lost.then(destroy);
    return Object.freeze({parameters,get candidate(){if(dead)throw Error('component caps destroyed');return output;},
      encode(encoder,{components,status,count}={}){
        if(dead)throw Error('component caps destroyed');
        const words=packComponentCapParameters(parameters,count),inputs=[components,status],sizes=[COMPONENT_CAP_BYTES,16];
        if(new Set(inputs).size!==2||inputs.some((b,i)=>!b||b===output||!Number.isInteger(b.size)
          ||b.size<sizes[i]||!(b.usage&usage.STORAGE)))throw RangeError('component cap storage invalid');
        if(!encoder?.beginComputePass)throw TypeError('component cap encoder required');
        const uniform=device.createBuffer({size:32,usage:usage.UNIFORM,mappedAtCreation:true});
        try{
          new Uint32Array(uniform.getMappedRange()).set(words);uniform.unmap();
          const group=device.createBindGroup({layout,entries:[uniform,...inputs,output].map((buffer,binding)=>({binding,
            resource:{buffer,size:[32,...sizes,COMPONENT_CAP_BYTES][binding]}}))});
          pipelines.forEach((pipeline,i)=>{const pass=encoder.beginComputePass({label:pipeline.label??'component cap geometry'});
            pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(i===1?129:1);pass.end();});
          return Object.freeze({candidate:output,uniforms:Object.freeze([uniform])});
        }catch(e){uniform.destroy();throw e;}
      },destroy,
    });
  }catch(e){while(scopes>0){scopes--;try{await device.popErrorScope();}catch{}}destroy();throw e;}
}
