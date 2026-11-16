export function instrumentSeededRootWork(source,selector,{stagnation=false}={}){
  if(typeof stagnation!=='boolean')throw TypeError('Explicit stagnation diagnostic policy required');
  if(source.includes('qaRootWork')||/@group\(3\)/.test(source))throw Error('Fresh fallback source required');
  const sample=selector.functionRange(source,'globalReliefTraceSample').text;
  const root=selector.functionRange(source,'intersectGlobalReliefDistance').text;
  if(!/\n  return miss;\s*}$/.test(root))throw Error('Root terminal exhaustion anchor changed');
  const sampling=sample.replace('{','{\n  qaRootWorkCalls+=1u;');
  let marked=root.replace(/\n  return miss;(\s*})$/,'\n  qaRootWorkExhausted=1u;\n  return miss;$1');
  const advance='    var tNext = min(t + stepT, tExit);';
  if(stagnation){
    if(root.split(advance).length!==2)throw Error('Root step diagnostic anchor changed');
    marked=marked.replace(advance,advance+'\n    if (tNext == t) { qaRootWorkStalled=1u; }');
  }
  const start='  let seed = rasterTerrainSeedAt(pixel,dims);',store='  storePrimaryHit(pixel, hit);';
  for(const anchor of [start,store])if(source.split(anchor).length!==2)throw Error('Fallback work entry drift');
  return source.replace(sample,sampling).replace(root,marked)
    .replace(start,'  qaRootWorkCalls=0u;qaRootWorkExhausted=0u;'+(stagnation?'qaRootWorkStalled=0u;':'')+'\n'+start)
    .replace(store,store+'\n  qaRootWork[u32(pixel.y)*dims.x+u32(pixel.x)]=qaRootWorkCalls|(qaRootWorkExhausted<<31u)'+(stagnation?'|(qaRootWorkStalled<<30u)':'')+';')+`
@group(3) @binding(0) var<storage,read_write> qaRootWork:array<u32>;
var<private> qaRootWorkCalls:u32;
var<private> qaRootWorkExhausted:u32;
`+(stagnation?'var<private> qaRootWorkStalled:u32;\n':'');
}

/** Instrumented work counts are diagnostic, never timing or clear-sky authority. */
export function createSeededRootWork({width,height,selector,stagnation=false}){
  const size=width*height*4;if(!Number.isSafeInteger(size)||size<4||size>64*1024*1024)throw Error('Bounded work target required');
  const modules=new WeakMap(),layouts=new WeakMap(),fallbacks=new WeakSet();let buffer,group,code=null;
  return Object.freeze({
    get buffer(){return buffer;},get source(){return code;},
    wrap(device){
      if(buffer)throw Error('One work device required');buffer=device.createBuffer({size,usage:140});
      const extra=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'storage',minBindingSize:size}}]});
      group=device.createBindGroup({layout:extra,entries:[{binding:0,resource:{buffer}}]});
      return new Proxy(device,{get(target,key){
        if(key==='createShaderModule')return descriptor=>{const module=target.createShaderModule(descriptor);modules.set(module,descriptor.code);return module;};
        if(key==='createPipelineLayout')return descriptor=>{const layout=target.createPipelineLayout(descriptor);layouts.set(layout,[...descriptor.bindGroupLayouts]);return layout;};
        if(key==='createComputePipelineAsync')return async descriptor=>{
          if(descriptor.compute?.entryPoint!=='traceRasterFallbackMain')return target.createComputePipelineAsync(descriptor);
          const groups=layouts.get(descriptor.layout);if(groups?.length!==3)throw Error('Explicit seed pipeline layout required');
          code=instrumentSeededRootWork(modules.get(descriptor.compute.module),selector,{stagnation});
          const pipeline=await target.createComputePipelineAsync({...descriptor,layout:target.createPipelineLayout({bindGroupLayouts:[...groups,extra]}),
            compute:{...descriptor.compute,module:target.createShaderModule({code})}});fallbacks.add(pipeline);return pipeline;
        };
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
      }});
    },
    encoder(encoder){
      encoder.clearBuffer(buffer);
      return new Proxy(encoder,{get(target,key){
        if(key==='beginComputePass')return descriptor=>{
          const pass=target.beginComputePass(descriptor);
          return new Proxy(pass,{get(p,k){
            if(k==='setPipeline')return pipeline=>{p.setPipeline(pipeline);if(fallbacks.has(pipeline))p.setBindGroup(3,group);};
            const value=Reflect.get(p,k,p);return typeof value==='function'?value.bind(p):value;
          }});
        };
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
      }});
    },
    dispose(){buffer?.destroy();}
  });
}
