/** Test-only pass timestamps. Does not alter production dispatch or physics. */
export function createGpuPassProfiler(device,{maxPasses=512,usage=globalThis.GPUBufferUsage,mapRead=globalThis.GPUMapMode?.READ}={}){
  if(!device.features.has('timestamp-query'))throw Error('timestamp-query not enabled');
  if(!Number.isInteger(maxPasses)||maxPasses<1||maxPasses>2048)throw RangeError('profiler capacity');
  const owned=[];let querySet,resolve,read,records=[],active=false,pending=false,dead=false;
  try{
    querySet=device.createQuerySet({type:'timestamp',count:maxPasses*2});owned.push(querySet);
    resolve=device.createBuffer({size:maxPasses*16,usage:usage.QUERY_RESOLVE|usage.COPY_SRC});owned.push(resolve);
    read=device.createBuffer({size:maxPasses*16,usage:usage.COPY_DST|usage.MAP_READ});owned.push(read);
  }catch(error){for(const resource of owned)resource.destroy();throw error;}
  const wrapped=new Proxy(device,{get(target,key){
    if(key==='createCommandEncoder')return options=>{
      const encoder=target.createCommandEncoder(options);
      return new Proxy(encoder,{get(enc,method){
        if(method==='beginComputePass'||method==='beginRenderPass')return (descriptor={})=>{
          if(!active)return enc[method](descriptor);
          if(descriptor.timestampWrites)throw Error('pass already has timestamps');
          if(records.length===maxPasses)throw RangeError('profiler pass capacity');
          const index=records.length*2;records.push(descriptor.label??options?.label??'unlabelled');
          return enc[method]({...descriptor,timestampWrites:{querySet,beginningOfPassWriteIndex:index,endOfPassWriteIndex:index+1}});
        };
        const value=Reflect.get(enc,method,enc);return typeof value==='function'?value.bind(enc):value;
      }});
    };
    const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
  return Object.freeze({device:wrapped,
    begin(){if(dead||active||pending)throw Error('profiler busy or disposed');records=[];active=true;},
    async finish(){
      if(dead||!active||pending)throw Error('profiler not recording');active=false;pending=true;
      try{
        if(!records.length)return {totalMs:0,passes:[]};
        const encoder=device.createCommandEncoder({label:'test-only pass timestamp resolve'});
        encoder.resolveQuerySet(querySet,0,records.length*2,resolve,0);
        encoder.copyBufferToBuffer(resolve,0,read,0,records.length*16);device.queue.submit([encoder.finish()]);
        await read.mapAsync(mapRead);
        try{
          const values=new BigUint64Array(read.getMappedRange().slice(0));
          const passes=records.map((label,i)=>{
            if(values[i*2+1]<values[i*2])throw Error('non-monotonic GPU timestamps');
            return {label,ms:Number(values[i*2+1]-values[i*2])/1e6};
          });
          return {totalMs:passes.reduce((sum,p)=>sum+p.ms,0),passes};
        }finally{read.unmap();}
      }finally{pending=false;}
    },
    async dispose(){if(pending)throw Error('profiler read pending');dead=true;active=false;await device.queue.onSubmittedWorkDone();
      for(const resource of [...owned]){resource.destroy();owned.splice(owned.indexOf(resource),1);}}
  });
}
