import { createLiquidGeometricSpec, packLiquidGeometricParameters } from '../engine/water/geometric-field.mjs';
import { packLiquidSparseParameters } from './liquid-sparse-support-gpu.mjs';

export const ISOLATED_COMPONENT_BYTES=(2+8192)*16;
const ENTRIES=['clearIsolatedComponents','prepareIsolatedComponents','classifyIsolatedComponents',
  'validateIsolatedComponents','publishIsolatedComponents'];
const USAGE={COPY_SRC:4,COPY_DST:8,UNIFORM:64,STORAGE:128};

export function packIsolatedComponentParameters(parameters,count){
  const {geometry,maxVisits=8192,maxTotalVisits=100000000}=parameters;
  const plan=packLiquidSparseParameters({...parameters,count,supportRadius:geometry?.influenceM});
  packLiquidGeometricParameters(1,count,geometry);
  const canonical=createLiquidGeometricSpec({influenceM:geometry.influenceM,
    particleVolumeM3:geometry.particleVolumeM3,maxVisits:geometry.maxVisits});
  if(canonical.radiusM!==geometry.radiusM)throw new RangeError('isolated component mass/radius mismatch');
  if(!Number.isInteger(maxVisits)||maxVisits<1||maxVisits>8192
    ||!Number.isInteger(maxTotalVisits)||maxTotalVisits<1||maxTotalVisits>1000000000){
    throw new RangeError('isolated component visit budget invalid');
  }
  const words=new Uint32Array(12),floats=new Float32Array(words.buffer);
  words.set([count,parameters.referenceCapacity,parameters.tileCapacity,maxVisits]);
  const planMetrics=new Float32Array(plan.buffer);
  floats.set([planMetrics[4],geometry.influenceM,geometry.radiusM,planMetrics[6]],4);
  words[8]=maxTotalVisits;
  return words;
}

/** Low-level queue-ordered owner. Caller fences uniform retirement and destruction. */
export async function createIsolatedComponentsGpu(device,source,options={}){
  const parameters=Object.freeze({referenceCapacity:options.referenceCapacity??32768,
    tileCapacity:options.tileCapacity??2048,pitch:Math.fround(options.pitch),tileCells:options.tileCells??8,
    geometry:Object.freeze({...options.geometry}),maxVisits:options.maxVisits??8192,
    maxTotalVisits:options.maxTotalVisits??100000000});
  packIsolatedComponentParameters(parameters,0);
  const usage=Object.freeze({...options.bufferUsage??globalThis.GPUBufferUsage??USAGE});
  const compute=options.shaderStageCompute??globalThis.GPUShaderStage?.COMPUTE??4;
  const signal=options.signal;
  if(typeof source!=='string'||!source.trim())throw new TypeError('isolated component WGSL required');
  signal?.throwIfAborted();
  const owned=[];let scopes=0,dead=false;
  const destroy=()=>{if(dead)return;dead=true;for(const buffer of owned){
    try{buffer.destroy();}catch{/* Continue cleaning up partially initialized resources. */}
  }};
  const alloc=(label,size)=>{
    const b=device.createBuffer({label,size,usage:usage.STORAGE|usage.COPY_SRC|usage.COPY_DST});owned.push(b);return b;
  };
  try{
    device.pushErrorScope('validation');scopes++;
    device.pushErrorScope('out-of-memory');scopes++;
    const layout=device.createBindGroupLayout({entries:Array.from({length:8},(_,binding)=>({binding,visibility:compute,
      buffer:{type:binding===0?'uniform':[1,2,3,7].includes(binding)?'read-only-storage':'storage',minBindingSize:binding===0?48:16}}))});
    const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
    const module=device.createShaderModule({code:source,label:'isolated mass component classification'});
    const jobs=ENTRIES.map(entryPoint=>Promise.resolve().then(()=>device.createComputePipelineAsync({
      layout:pipelineLayout,compute:{module,entryPoint}})));
    jobs.forEach(job=>job.catch(()=>{}));
    const candidate=alloc('isolated component candidate',ISOLATED_COMPONENT_BYTES),
      status=alloc('isolated component status',16),published=alloc('isolated component publication',ISOLATED_COMPONENT_BYTES),
      frozen=alloc('isolated component frozen',ISOLATED_COMPONENT_BYTES);
    scopes--;const allocation=device.popErrorScope();
    scopes--;const validation=device.popErrorScope();
    const settled=await Promise.allSettled([...jobs,allocation,validation]);
    const rejected=settled.find(result=>result.status==='rejected');if(rejected)throw rejected.reason;
    for(const result of settled.slice(ENTRIES.length))if(result.value)throw Error(result.value.message);
    signal?.throwIfAborted();
    const pipelines=settled.slice(0,ENTRIES.length).map(result=>result.value);
    if(device.lost)void device.lost.then(destroy);
    return Object.freeze({parameters,byteLength:ISOLATED_COMPONENT_BYTES,
      get publication(){if(dead)throw Error('isolated component owner destroyed');return published;},
      get status(){if(dead)throw Error('isolated component owner destroyed');return status;},
      encode(encoder,{positions,plan,planStatus,planParameters,count}={}){
        if(dead)throw Error('isolated component owner destroyed');
        const words=packIsolatedComponentParameters(parameters,count);
        const topology=packLiquidSparseParameters({...planParameters,count});
        if(topology[1]!==words[1]||topology[2]!==words[2]||topology[4]!==words[4]
          ||topology[5]!==words[5]||topology[6]!==words[7])throw new RangeError('isolated component planner ABI mismatch');
        const external=[positions,plan,planStatus];
        const sizes=[Math.max(16,count*16),(8+parameters.tileCapacity*4+parameters.referenceCapacity)*4,16];
        if(new Set(external).size!==external.length||external.some((buffer,i)=>!buffer
          ||!Number.isInteger(buffer.size)||buffer.size<sizes[i]||!(buffer.usage&usage.STORAGE)||owned.includes(buffer))){
          throw new RangeError('isolated component requires distinct external particles/plan/status');
        }
        if(!encoder?.copyBufferToBuffer||!encoder?.beginComputePass)throw new TypeError('command encoder required');
        const uniform=device.createBuffer({size:48,usage:usage.UNIFORM,mappedAtCreation:true});
        try{
          new Uint32Array(uniform.getMappedRange()).set(words);uniform.unmap();
          const buffers=[uniform,positions,plan,planStatus,candidate,status,published,frozen];
          const group=device.createBindGroup({layout,entries:buffers.map((buffer,binding)=>({binding,resource:{buffer,
            size:binding===0?48:binding<=3?sizes[binding-1]:binding===5?16:ISOLATED_COMPONENT_BYTES}}))});
          encoder.copyBufferToBuffer(published,0,frozen,0,ISOLATED_COMPONENT_BYTES);
          const groups=[Math.ceil(ISOLATED_COMPONENT_BYTES/16/64),1,Math.ceil(Math.max(1,count)/64),1,Math.ceil(ISOLATED_COMPONENT_BYTES/16/64)];
          pipelines.forEach((pipeline,i)=>{
            const pass=encoder.beginComputePass({label:ENTRIES[i]});pass.setPipeline(pipeline);pass.setBindGroup(0,group);
            pass.dispatchWorkgroups(groups[i]);pass.end();
          });
          return Object.freeze({publication:published,status,uniforms:Object.freeze([uniform])});
        }catch(error){uniform.destroy();throw error;}
      },destroy,
    });
  }catch(error){
    while(scopes>0){scopes--;try{await device.popErrorScope();}catch{}}
    destroy();throw error;
  }
}
