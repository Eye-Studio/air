import { createLiquidSparseSupportGpu, packLiquidSparseParameters } from './liquid-sparse-support-gpu.mjs';
import { createSparseGeometricGpu, packSparseGeometricParameters } from './liquid-sparse-geometric-gpu.mjs';

export function createSparseSurfaceParameters(options={}) {
  const parameters=Object.freeze({referenceCapacity:options.referenceCapacity??32768,
    tileCapacity:options.tileCapacity??2048,nodeCapacity:options.nodeCapacity??1048576,
    pitch:Math.fround(options.pitch),tileCells:options.tileCells??8,
    geometry:Object.freeze({...options.geometry}),maxTotalVisits:options.maxTotalVisits??100000000});
  packSparseGeometricParameters(parameters,0);
  packLiquidSparseParameters({...parameters,supportRadius:parameters.geometry.influenceM,count:0});
  return parameters;
}

/** Queue-ordered sparse topology -> frozen geometric publication; no particle readback. */
export async function createLiquidSparseSurfaceGpu(device,sources,options={}) {
  options={...options,bufferUsage:options.bufferUsage?Object.freeze({...options.bufferUsage}):undefined};
  sources={...sources};
  const parameters=createSparseSurfaceParameters(options);
  if(!device?.queue?.submit||!device.queue.onSubmittedWorkDone)throw new TypeError('sparse surface requires a fenced GPU queue');
  if(typeof sources?.topology!=='string'||!sources.topology.trim()
    ||typeof sources?.geometric!=='string'||!sources.geometric.trim())throw new TypeError('assembled sparse surface sources required');
  let topology,field,dead=false,disposal=null,revision=0;
  const retained=new Set();
  const destroy=()=>{retained.forEach(b=>b.destroy());retained.clear();field?.destroy();topology?.destroy();};
  const fence=()=>{
    try{return Promise.resolve(device.queue.onSubmittedWorkDone());}catch(error){return Promise.reject(error);}
  };
  const retire=uniforms=>{
    uniforms.forEach(b=>retained.add(b));
    const completion=fence().then(()=>{
      uniforms.forEach(b=>{if(retained.delete(b))b.destroy();});
    });
    completion.catch(()=>{});
    return completion;
  };
  try {
    options.signal?.throwIfAborted();
    topology=await createLiquidSparseSupportGpu(device,sources.topology,{...parameters,
      supportRadius:parameters.geometry.influenceM,bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
    options.signal?.throwIfAborted();
    field=await createSparseGeometricGpu(device,sources.geometric,{...parameters,
      bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
    options.signal?.throwIfAborted();
    if(device.lost)void device.lost.then(()=>{dead=true;destroy();});
    return Object.freeze({parameters,nodeCount:parameters.nodeCapacity,
      get field(){if(dead)throw Error('sparse surface disposed');return field.field;},
      get status(){if(dead)throw Error('sparse surface disposed');return field.status;},
      reconstruct(positions,count,vessel) {
        if(dead)throw Error('sparse surface disposed');
        const uniforms=[];let submitted=false,scopeOpen=false;
        try {
          device.pushErrorScope('validation');scopeOpen=true;
          const encoder=device.createCommandEncoder({label:'sparse liquid surface reconstruction'});
          const plan=topology.encode(encoder,{positions,count});uniforms.push(...plan.uniforms);
          const publication=field.encode(encoder,{positions,count,vessel,plan:plan.plan,planStatus:plan.status,
            planParameters:topology.parameters});uniforms.push(...publication.uniforms);
          device.queue.submit([encoder.finish()]);submitted=true;revision++;
          const retirement=retire(uniforms);
          scopeOpen=false;
          const validation=device.popErrorScope();
          const completion=Promise.all([retirement,validation]).then(([,error])=>{
            if(error)throw Error(`sparse surface submission: ${error.message}`);
          });
          completion.catch(()=>{});
          return Object.freeze({field:field.field,status:field.status,revision,completion});
        }catch(error){
          if(submitted)uniforms.forEach(b=>retained.add(b));else uniforms.forEach(b=>b.destroy());
          if(scopeOpen){
            try{Promise.resolve(device.popErrorScope()).catch(()=>{});}catch{}
          }
          throw error;
        }
      },
      dispose() {
        dead=true;
        if(!disposal){
          const attempt=fence().then(destroy).catch(error=>{if(disposal===attempt)disposal=null;throw error;});
          disposal=attempt;
        }
        return disposal;
      },
    });
  }catch(error){destroy();throw error;}
}
