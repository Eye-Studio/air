/** QA-only partition of fallback rows; no intersection or material changes. */
export function createSeededFallbackBands({height,boundaries=[0,64,128,height]}={}){
  if(!Number.isSafeInteger(height)||height<1||height>16384||!Array.isArray(boundaries)||boundaries.length!==4
    ||boundaries[0]!==0||boundaries[3]!==height||boundaries.some((n,i)=>!Number.isSafeInteger(n)||i>0&&n<=boundaries[i-1]))
    throw TypeError('Three contiguous bounded row bands required');
  const cuts=boundaries.slice(),sources=new WeakMap(),pipelines=new WeakMap(),devices=new WeakMap(),encoded=new WeakSet(),records=[];
  return Object.freeze({
    snapshot:()=>records.map(r=>({...r})),
    wrap(device){
      if(devices.has(device))return devices.get(device);
      const proxy=new Proxy(device,{get(target,key){
        if(key==='createShaderModule')return descriptor=>{const module=target.createShaderModule(descriptor);sources.set(module,descriptor.code);return module;};
        if(key==='createComputePipelineAsync')return async descriptor=>{
          const pipeline=await target.createComputePipelineAsync(descriptor),entry=descriptor.compute?.entryPoint;
          if(entry==='traceRasterCoveredMain')pipelines.set(pipeline,[{pipeline,label:'seed-covered'}]);
          if(entry==='traceRasterFallbackMain'){
            const source=sources.get(descriptor.compute.module),anchor='  let seed = rasterTerrainSeedAt(pixel,dims);';
            if(typeof source!=='string'||source.split(anchor).length!==2)throw Error('Fallback band source drift');
            const variants=[];
            for(let i=0;i<3;i++){
              const code=source.replace(anchor,`  if(pixel.y<${cuts[i]}||pixel.y>=${cuts[i+1]}){return;}\n`+anchor),label='seed-fallback-'+i;
              const module=target.createShaderModule({code,label});
              variants.push({label,pipeline:await target.createComputePipelineAsync({...descriptor,compute:{...descriptor.compute,module}})});
              records.push({label,minY:cuts[i],maxY:cuts[i+1],source:code});
            }
            pipelines.set(pipeline,variants);
          }
          return pipeline;
        };
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
      }});devices.set(device,proxy);return proxy;
    },
    encoder(encoder,passDescriptor=label=>({label})){
      if(encoded.has(encoder))throw Error('Duplicate band encoder');encoded.add(encoder);let begun=false;
      return new Proxy(encoder,{get(target,key){
        if(key==='beginComputePass')return ()=>{
          if(begun)throw Error('Unexpected band compute pass');begun=true;
          let selected=null,count=0,closed=false;const groups=new Map();
          const active=()=>{if(closed)throw Error('Band pass ended');};
          return {
            setBindGroup(i,g,...rest){active();if(rest.length)throw Error('Unsupported band offsets');groups.set(i,g);},
            setPipeline(p){active();selected=pipelines.get(p);if(!selected)throw Error('Unobserved band pipeline');},
            dispatchWorkgroups(...dimensions){
              active();if(!selected||selected[0].label!==(count===0?'seed-covered':count===1?'seed-fallback-0':null)
                ||![0,1,2].every(i=>groups.has(i)))throw Error('Band dispatch order/bindings changed');
              for(const {pipeline,label}of selected){
                const pass=target.beginComputePass({...passDescriptor(label),label});
                try{pass.setPipeline(pipeline);for(const[i,g]of groups)pass.setBindGroup(i,g);pass.dispatchWorkgroups(...dimensions);}
                finally{pass.end();}
              }count++;
            },
            end(){active();closed=true;if(count!==2)throw Error('Incomplete band dispatch');}
          };
        };
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
      }});
    }
  });
}
