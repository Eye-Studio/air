import { createLiquidSparseSupportGpu, packLiquidSparseParameters } from './liquid-sparse-support-gpu.mjs';
import { createSparseGeometricGpu, packSparseGeometricParameters } from './liquid-sparse-geometric-gpu.mjs';
import { createIsolatedComponentsGpu } from './liquid-isolated-components-gpu.mjs';
import { createJointLiquidPublicationGpu } from './liquid-joint-publication-gpu.mjs';
import { createComponentTagsGpu } from './liquid-component-tags-gpu.mjs';
import { createComponentCapsGpu,packComponentCapParameters } from './liquid-component-caps-gpu.mjs';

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
  const coupled=options.isolatedComponents===true;
  const exclude=options.excludeIsolatedComponents===true;
  const analytic=options.analyticCaps===true;
  if(analytic&&!exclude)throw RangeError('analytic caps require isolated exclusion');
  const capParameters=analytic?Object.freeze({floorY:options.floorY,
    volumeM3:parameters.geometry.particleVolumeM3,freeRadiusM:parameters.geometry.radiusM,
    influenceM:parameters.geometry.influenceM}):undefined;
  if(analytic){
    packComponentCapParameters(capParameters,0);
    if(typeof sources.caps!=='string'||!sources.caps.trim())throw TypeError('component caps WGSL required');
  }
  if(exclude&&!coupled)throw RangeError('isolated exclusion requires coupled publication');
  if(exclude&&(typeof sources.tags!=='string'||!sources.tags.trim()))throw TypeError('component tags WGSL required');
  if(coupled&&(typeof sources.isolation!=='string'||!sources.isolation.trim()
    ||typeof sources.joint!=='string'||!sources.joint.trim()))throw TypeError('coupled sparse surface sources required');
  if(!device?.queue?.submit||!device.queue.onSubmittedWorkDone)throw new TypeError('sparse surface requires a fenced GPU queue');
  if(typeof sources?.topology!=='string'||!sources.topology.trim()
    ||typeof sources?.geometric!=='string'||!sources.geometric.trim())throw new TypeError('assembled sparse surface sources required');
  let topology,field,isolation,joint,tags,caps,dead=false,disposal=null,revision=0;
  const retained=new Set();
  const released=new Set();
  const releaseUniforms=uniforms=>{
    const errors=[];
    for(const b of uniforms){
      if(!retained.has(b))continue;
      try{b.destroy();retained.delete(b);}catch(error){errors.push(error);}
    }
    if(errors.length)throw new AggregateError(errors,'sparse uniform retirement');
  };
  const destroy=()=>{
    const errors=[];
    try{releaseUniforms(Array.from(retained));}catch(error){errors.push(error);}
    for(const child of [caps,tags,joint,isolation,field,topology]){
      if(!child||released.has(child))continue;
      try{child.destroy();released.add(child);}catch(error){errors.push(error);}
    }
    if(errors.length)throw new AggregateError(errors,'sparse owner retirement');
  };
  const fence=()=>{
    try{return Promise.resolve(device.queue.onSubmittedWorkDone());}catch(error){return Promise.reject(error);}
  };
  const retire=uniforms=>{
    uniforms.forEach(b=>retained.add(b));
    const completion=fence().then(()=>{
      releaseUniforms(uniforms);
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
      renderTags:exclude,
      bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
    if(coupled){
      options.signal?.throwIfAborted();
      isolation=await createIsolatedComponentsGpu(device,sources.isolation,{...parameters,
        signal:options.signal,bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
      joint=await createJointLiquidPublicationGpu(device,sources.joint,{...parameters,capParameters,
        signal:options.signal,bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
      if(exclude)tags=await createComponentTagsGpu(device,sources.tags,{signal:options.signal,
        bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
      if(analytic)caps=await createComponentCapsGpu(device,sources.caps,{...capParameters,signal:options.signal,
        bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
    }
    options.signal?.throwIfAborted();
    if(device.lost)void device.lost.then(()=>{dead=true;try{destroy();}catch{/* dispose retains retry ownership */}});
    return Object.freeze({parameters,nodeCount:parameters.nodeCapacity,
      get field(){if(dead)throw Error('sparse surface disposed');return joint?.field??field.field;},
      get status(){if(dead)throw Error('sparse surface disposed');return joint?.status??field.status;},
      get components(){if(dead)throw Error('sparse surface disposed');return joint?.components??null;},
      reconstruct(positions,count,vessel) {
        if(dead)throw Error('sparse surface disposed');
        const uniforms=[];let submitted=false,scopeOpen=false;
        try {
          device.pushErrorScope('validation');scopeOpen=true;
          const encoder=device.createCommandEncoder({label:'sparse liquid surface reconstruction'});
          const plan=topology.encode(encoder,{positions,count});uniforms.push(...plan.uniforms);
          if(coupled){
            const classified=isolation.encode(encoder,{positions,count,plan:plan.plan,planStatus:plan.status,
              planParameters:topology.parameters});uniforms.push(...classified.uniforms);
          }
          let renderPositions=positions;
          if(exclude){
            const tagged=tags.encode(encoder,{positions,components:isolation.publication,status:isolation.status,count});
            uniforms.push(...tagged.uniforms);renderPositions=tagged.positions;
          }
          const publication=field.encode(encoder,{positions:renderPositions,count,vessel,plan:plan.plan,planStatus:plan.status,
            planParameters:topology.parameters});uniforms.push(...publication.uniforms);
          let renderComponents=isolation?.publication;
          if(analytic){
            const cap=caps.encode(encoder,{components:isolation.publication,status:isolation.status,count});
            uniforms.push(...cap.uniforms);renderComponents=cap.candidate;
          }
          if(coupled){
            const accepted=joint.encode(encoder,{field:field.field,components:renderComponents,
              fieldStatus:field.status,componentStatus:isolation.status,count,revision:revision+1});
            uniforms.push(...accepted.uniforms);
          }
          const commands=encoder.finish();
          // A synchronous submit failure may leave execution uncertain; fence before cleanup.
          uniforms.forEach(b=>retained.add(b));submitted=true;
          device.queue.submit([commands]);revision++;
          const retirement=retire(uniforms);
          scopeOpen=false;
          const validation=device.popErrorScope();
          const completion=Promise.all([retirement,validation]).then(([,error])=>{
            if(error)throw Error(`sparse surface submission: ${error.message}`);
          });
          completion.catch(()=>{});
          return Object.freeze({field:joint?.field??field.field,status:joint?.status??field.status,
            components:joint?.components??null,revision,completion});
        }catch(error){
          uniforms.forEach(b=>retained.add(b));
          if(!submitted){
            try{releaseUniforms(uniforms);}catch{
              const original=error;
              const retry=()=>releaseUniforms(uniforms);
              try{Object.defineProperty(error,'retireResources',{value:retry,configurable:true});}
              catch{error=new Error(original?.message??String(original),{cause:original});
                Object.defineProperty(error,'retireResources',{value:retry,configurable:true});}
            }
          }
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
  }catch(error){
    const inherited=typeof error?.retireResources==='function'?error.retireResources.bind(error):null;
    const retry=()=>{
      const errors=[];
      try{destroy();}catch(failure){errors.push(failure);}
      try{inherited?.();}catch(failure){errors.push(failure);}
      if(errors.length)throw new AggregateError(errors,'sparse initialization retirement');
    };
    try{retry();}catch{
      const original=error;
      try{Object.defineProperty(error,'retireResources',{value:retry,configurable:true});}
      catch{error=new Error(original?.message??String(original),{cause:original});
        Object.defineProperty(error,'retireResources',{value:retry,configurable:true});}
    }
    throw error;
  }
}
