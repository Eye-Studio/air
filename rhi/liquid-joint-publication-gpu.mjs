import { packSparseGeometricParameters } from './liquid-sparse-geometric-gpu.mjs';
import { ISOLATED_COMPONENT_BYTES } from './liquid-isolated-components-gpu.mjs';
import { packComponentCapParameters } from './liquid-component-caps-gpu.mjs';

const USAGE={COPY_SRC:4,COPY_DST:8,UNIFORM:64,STORAGE:128};
export function packJointLiquidParameters(parameters,count,revision){
  const field=packSparseGeometricParameters(parameters,count);
  if(!Number.isInteger(revision)||revision<1||revision>0xffffffff)throw RangeError('joint revision invalid');
  const words=new Uint32Array(16);
  words.set([field[10],count,parameters.tileCapacity,parameters.nodeCapacity]);
  words.set(field.slice(4,8),4);words[8]=revision;
  if(parameters.capParameters!==undefined){
    const caps=packComponentCapParameters(parameters.capParameters,count);
    if(caps[6]!==field[6]||caps[7]!==field[5])throw RangeError('joint cap geometry mismatch');
    words[9]=1;words.set(caps.slice(4,8),12);
  }
  return words;
}

/** Caller fences resources; accepted outputs change only on joint admission. */
export async function createJointLiquidPublicationGpu(device,source,options={}){
  const parameters=Object.freeze({...options,geometry:Object.freeze({...options.geometry}),
    capParameters:options.capParameters===undefined?undefined:Object.freeze({...options.capParameters})});
  const first=packJointLiquidParameters(parameters,0,1);
  if(typeof source!=='string'||!source.trim())throw TypeError('joint WGSL required');
  const usage=Object.freeze({...options.bufferUsage??globalThis.GPUBufferUsage??USAGE});
  const compute=options.shaderStageCompute??globalThis.GPUShaderStage?.COMPUTE??4;
  const signal=options.signal;signal?.throwIfAborted();
  const owned=[];let dead=false,scopes=0;
  const destroy=()=>{if(dead)return;dead=true;for(const b of owned){try{b.destroy();}catch{}}};
  try{
    device.pushErrorScope('validation');scopes++;
    device.pushErrorScope('out-of-memory');scopes++;
    const layout=device.createBindGroupLayout({entries:Array.from({length:8},(_,binding)=>({binding,visibility:compute,
      buffer:{type:binding===0?'uniform':binding<5?'read-only-storage':'storage',minBindingSize:binding===0?64:binding===7?32:16}}))});
    const module=device.createShaderModule({code:source});
    const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const jobs=['validateJointLiquidPublication','publishJointLiquidPublication'].map(entryPoint=>
      Promise.resolve().then(()=>device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint}})));
    jobs.forEach(job=>job.catch(()=>{}));
    const sizes=[first[0]*4,ISOLATED_COMPONENT_BYTES,32];
    for(const size of sizes)owned.push(device.createBuffer({size,usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST}));
    scopes--;const allocation=device.popErrorScope();scopes--;const validation=device.popErrorScope();
    const results=await Promise.allSettled([...jobs,allocation,validation]);
    for(const r of results){if(r.status==='rejected')throw r.reason;}
    for(const r of results.slice(2)){if(r.value)throw Error(r.value.message);}
    signal?.throwIfAborted();
    const pipelines=results.slice(0,2).map(r=>r.value);
    if(device.lost)void device.lost.then(destroy);
    return Object.freeze({parameters,byteLength:sizes[0],
      get field(){if(dead)throw Error('joint owner destroyed');return owned[0];},
      get components(){if(dead)throw Error('joint owner destroyed');return owned[1];},
      get status(){if(dead)throw Error('joint owner destroyed');return owned[2];},
      encode(encoder,{field,components,fieldStatus,componentStatus,count,revision}={}){
        if(dead)throw Error('joint owner destroyed');
        const words=packJointLiquidParameters(parameters,count,revision);
        const inputs=[field,components,fieldStatus,componentStatus],minimum=[sizes[0],sizes[1],16,16];
        if(new Set(inputs).size!==4||inputs.some((b,i)=>!b||owned.includes(b)
          ||!Number.isInteger(b.size)||b.size<minimum[i]||!(b.usage&usage.STORAGE)))throw RangeError('joint external storage invalid');
        if(!encoder?.beginComputePass)throw TypeError('joint command encoder required');
        const uniform=device.createBuffer({size:64,usage:usage.UNIFORM,mappedAtCreation:true});
        try{
          new Uint32Array(uniform.getMappedRange()).set(words);uniform.unmap();
          const buffers=[uniform,...inputs,...owned],bindingSizes=[64,...minimum,...sizes];
          const group=device.createBindGroup({layout,entries:buffers.map((buffer,binding)=>({binding,resource:{buffer,size:bindingSizes[binding]}}))});
          pipelines.forEach((pipeline,i)=>{
            const pass=encoder.beginComputePass({label:i===0?'joint liquid admission':'joint liquid publication'});
            pass.setPipeline(pipeline);pass.setBindGroup(0,group);
            pass.dispatchWorkgroups(i===0?1:Math.ceil(Math.max(words[0]/4,8194)/64));pass.end();
          });
          return Object.freeze({field:owned[0],components:owned[1],status:owned[2],uniforms:Object.freeze([uniform])});
        }catch(error){uniform.destroy();throw error;}
      },destroy,
    });
  }catch(error){while(scopes>0){scopes--;try{await device.popErrorScope();}catch{}}destroy();throw error;}
}
