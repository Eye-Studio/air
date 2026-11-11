/** QA-only encoder ranges. Disabled mode preserves encoder identity. */
export function profilePassLabels(encoder, role = null) {
  if(role===null)return encoder;
  if(!['reference','candidate','preparation'].includes(role))throw TypeError('Profile owner role');
  return new Proxy(encoder,{get(target,key){
    if(key==='beginComputePass'||key==='beginRenderPass')return descriptor=>{
      target.pushDebugGroup(`AirLocalProfile/${role}/${descriptor?.label??key}`);
      let pass;
      try{pass=target[key](descriptor);}catch(error){target.popDebugGroup();throw error;}
      return new Proxy(pass,{get(p,k){
        if(k==='end')return()=>{try{p.end();}finally{target.popDebugGroup();}};
        const value=p[k];return typeof value==='function'?value.bind(p):value;
      }});
    };
    const value=target[key];return typeof value==='function'?value.bind(target):value;
  }});
}
