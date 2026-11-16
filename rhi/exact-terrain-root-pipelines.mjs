import {createExactTerrainRootProducer} from '../shaders/webgpu/exact-terrain-root-producer.mjs';
import {createExactTerrainRootConsumer} from '../shaders/webgpu/exact-terrain-root-consumer.mjs';

const require=(ok,message)=>{if(!ok)throw TypeError('Exact terrain pipelines: '+message);};
const object=x=>x!==null&&typeof x==='object';

/** OFF pipeline adapter. Cold inputs must be immutable owned writer resources;
 * warm scene/primary groups are current-frame borrowed bindings. No submission,
 * source authentication, publication or ordinary frame-graph registration. */
export async function createExactTerrainRootPipelines({device,source,selector,resourceContracts,
  sceneBindGroupLayout,primaryBindGroupLayout,onSource=()=>{}}={}){
  require(device&&sceneBindGroupLayout&&primaryBindGroupLayout&&resourceContracts?.sceneLayout
    &&resourceContracts.layouts?.primary,'device and actual scene/primary contracts');
  const warm=createExactTerrainRootConsumer(source,selector);
  const cold=createExactTerrainRootProducer(source,selector,[{entries:resourceContracts.sceneLayout},
    {entries:resourceContracts.layouts.primary},{entries:[]}]);
  const messages=[];
  require(typeof onSource==='function','source recorder callback');
  async function pipeline(stage,layouts,label){
    await onSource({label,code:stage.code,entryPoint:stage.entryPoint});
    const module=device.createShaderModule({label,code:stage.code});
    const info=await module.getCompilationInfo();messages.push({label,messages:Array.from(info.messages,m=>({type:m.type,message:m.message}))});
    require(!info.messages.some(m=>m.type==='error'),'shader compilation '+label);
    return device.createComputePipelineAsync({label,layout:device.createPipelineLayout({bindGroupLayouts:layouts}),
      compute:{module,entryPoint:stage.entryPoint}});
  }
  const warmLayout=device.createBindGroupLayout({entries:warm.layout});
  const warmPipeline=await pipeline(warm,[sceneBindGroupLayout,primaryBindGroupLayout,warmLayout],'exact-terrain-warm');
  const stages={};
  for(const name of ['seed','advance']){
    const stage=cold[name],layouts=stage.bindGroups.map(d=>device.createBindGroupLayout(d));
    stages[name]={stage,layouts,pipeline:await pipeline(stage,layouts,'exact-terrain-'+name)};
  }
  const warmGroups=new WeakMap();
  function warmGroup(view,metadata){
    require(object(view)&&object(metadata),'borrowed root view and metadata');
    let byMetadata=warmGroups.get(view);if(!byMetadata){byMetadata=new WeakMap();warmGroups.set(view,byMetadata);}
    let group=byMetadata.get(metadata);
    if(!group){group=device.createBindGroup({layout:warmLayout,entries:[{binding:0,resource:view},
      {binding:1,resource:{buffer:metadata}}]});byMetadata.set(metadata,group);}
    return group;
  }
  function encodeCold(name,target){
    require(target?.encoder&&Array.isArray(target.dispatch)&&target.dispatch.length===3
      &&target.dispatch.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=65535),'bounded cold dispatch');
    const {stage,layouts,pipeline}=stages[name];
    const resources=new Map([['0:0',target.uniformBuffer],['0:18',target.fieldBuffer],
      ['3:0',target.targetView],['3:1',target.queueBuffer],['3:2',target.ledgerBuffer],['3:3',target.paramsBuffer]]);
    const groups=stage.bindGroups.map((d,i)=>device.createBindGroup({layout:layouts[i],entries:d.entries.map(entry=>{
      const resource=resources.get(i+':'+entry.binding);require(object(resource),'captured writer binding '+i+':'+entry.binding);
      return {binding:entry.binding,resource:entry.storageTexture?resource:{buffer:resource}};
    })}));
    const pass=target.encoder.beginComputePass({label:'exact-terrain-'+name});
    try{pass.setPipeline(pipeline);groups.forEach((group,i)=>pass.setBindGroup(i,group));pass.dispatchWorkgroups(...target.dispatch);}
    finally{pass.end();}
  }
  return Object.freeze({metadataBytes:warm.metadataBytes,projection:warm.projection,
    compilation:Object.freeze(messages.map(m=>Object.freeze(m))),
    encodeSeed:target=>encodeCold('seed',target),encodeAdvance:target=>encodeCold('advance',target),
    encodeRead({encoder,sceneBindGroup,primaryBindGroup,rootView,metadataBuffer,viewport,passDescriptor}={}){
      require(encoder&&object(sceneBindGroup)&&object(primaryBindGroup)&&viewport
        &&['width','height'].every(k=>Number.isInteger(viewport[k])&&viewport[k]>0&&viewport[k]<=4096),'current-frame warm bindings/viewport');
      const group=warmGroup(rootView,metadataBuffer);
      const pass=encoder.beginComputePass({...passDescriptor,label:'exact-terrain-warm'});
      try{pass.setPipeline(warmPipeline);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,primaryBindGroup);
        pass.setBindGroup(2,group);pass.dispatchWorkgroups(Math.ceil(viewport.width/8),Math.ceil(viewport.height/8),1);}
      finally{pass.end();}
      return true;
    }});
}
