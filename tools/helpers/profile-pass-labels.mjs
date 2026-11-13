/** QA-only encoder ranges. Disabled mode preserves encoder identity. */
export function profilePassLabels(encoder, role = null, pipelineLabel = null, passLabelResolver = null) {
  if(role===null)return encoder;
  if(!['reference','candidate','preparation','workload'].includes(role))throw TypeError('Profile owner role');
  if(pipelineLabel!==null&&typeof pipelineLabel!=='function')throw TypeError('Profile pipeline label resolver');
  if(passLabelResolver!==null&&typeof passLabelResolver!=='function')throw TypeError('Profile pass label resolver');
  return new Proxy(encoder,{get(target,key){
    if(key==='beginComputePass'||key==='beginRenderPass')return descriptor=>{
      const label=passLabelResolver?passLabelResolver(descriptor,key):descriptor?.label??key;
      if(passLabelResolver&&(typeof label!=='string'||label.length===0))throw TypeError('Profile pass label');
      target.pushDebugGroup(`AirLocalProfile/${role}/${label}`);
      let pass,inner=false;
      try{pass=target[key](descriptor);}catch(error){target.popDebugGroup();throw error;}
      return new Proxy(pass,{get(p,k){
        if(k==='setPipeline'&&pipelineLabel)return pipeline=>{
          if(inner){p.popDebugGroup();inner=false;}
          p.setPipeline(pipeline);
          const label=pipelineLabel(pipeline);
          if(label!==null&&label!==undefined){
            if(!/^p\d+$/.test(label))throw TypeError('Profile pipeline id');
            p.pushDebugGroup(`AirLocalPipeline/${role}/${label}`);inner=true;
          }
        };
        if(k==='end')return()=>{try{if(inner){p.popDebugGroup();inner=false;}p.end();}finally{target.popDebugGroup();}};
        const value=p[k];return typeof value==='function'?value.bind(p):value;
      }});
    };
    const value=target[key];return typeof value==='function'?value.bind(target):value;
  }});
}
