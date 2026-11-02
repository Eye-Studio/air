/** Loopback QA instrumentation. Weak keys do not retain retired devices/pipelines. */
export function captureComputeSources(gpu){
  const modules=new WeakMap(),pipelines=new WeakMap(),adapters=new WeakSet(),devices=new WeakSet();
  const requestAdapter=gpu.requestAdapter.bind(gpu);
  gpu.requestAdapter=async(...args)=>{
    const adapter=await requestAdapter(...args);if(!adapter||adapters.has(adapter))return adapter;
    adapters.add(adapter);const requestDevice=adapter.requestDevice.bind(adapter);
    adapter.requestDevice=async(...values)=>{
      const device=await requestDevice(...values);if(devices.has(device))return device;devices.add(device);
      const createModule=device.createShaderModule.bind(device),createPipeline=device.createComputePipelineAsync.bind(device);
      device.createShaderModule=descriptor=>{const module=createModule(descriptor);
        if(typeof descriptor.code==='string')modules.set(module,descriptor.code);return module;};
      device.createComputePipelineAsync=async descriptor=>{
        const code=modules.get(descriptor.compute.module),pipeline=await createPipeline(descriptor);
        if(code)pipelines.set(pipeline,Object.freeze({code,entryPoint:descriptor.compute.entryPoint,
          constants:descriptor.compute.constants?Object.freeze({...descriptor.compute.constants}):undefined}));
        return pipeline;
      };
      return device;
    };
    return adapter;
  };
  return Object.freeze({get:pipeline=>pipelines.get(pipeline)});
}
