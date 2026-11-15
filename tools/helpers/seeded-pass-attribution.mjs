const entries=new Map([['traceRasterCoveredMain','seed-covered'],['traceRasterFallbackMain','seed-fallback']]);

/** QA-only: split the owner's two dispatches into individually timestampable
 * passes. Additional pass boundaries are part of this diagnostic's cost. */
export function createSeededPassAttribution(){
  const pipelines=new WeakMap(),devices=new WeakMap(),encoders=new WeakMap();
  return Object.freeze({
    wrap(device){
      if(devices.has(device))return devices.get(device);
      const proxy=new Proxy(device,{get(target,key){
        if(key==='createComputePipelineAsync')return async descriptor=>{
          const pipeline=await target.createComputePipelineAsync(descriptor),label=entries.get(descriptor.compute?.entryPoint);
          if(label)pipelines.set(pipeline,label);return pipeline;
        };
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
      }});devices.set(device,proxy);return proxy;
    },
    encoder(encoder,passDescriptor=label=>({label})){
      if(encoders.has(encoder))throw Error('One attribution wrapper per encoder');
      let begun=false;
      const proxy=new Proxy(encoder,{get(target,key){
        if(key==='beginComputePass')return ()=>{
          if(begun)throw Error('Unexpected second combined seed compute pass');begun=true;
          const groups=new Map();let pipeline=null,closed=false,count=0;
          const active=()=>{if(closed)throw Error('Seed diagnostic pass ended');};
          return {
            setBindGroup(index,group,...rest){active();if(rest.length)throw Error('Dynamic offsets are outside the seed diagnostic contract');groups.set(index,group);},
            setPipeline(value){active();if(!pipelines.has(value))throw Error('Unobserved seed pipeline');pipeline=value;},
            dispatchWorkgroups(...dimensions){
              active();const label=pipelines.get(pipeline),expected=count===0?'seed-covered':count===1?'seed-fallback':null;
              if(label!==expected||![0,1,2].every(i=>groups.has(i)))throw Error('Seed dispatch order or bindings changed');
              const descriptor=passDescriptor(label),pass=target.beginComputePass({...descriptor,label});
              try{pass.setPipeline(pipeline);for(const[index,group]of groups)pass.setBindGroup(index,group);pass.dispatchWorkgroups(...dimensions);}
              finally{pass.end();}count++;
            },
            end(){active();closed=true;if(count!==2)throw Error('Both seed dispatches must execute');}
          };
        };
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
      }});encoders.set(encoder,proxy);return proxy;
    }
  });
}
