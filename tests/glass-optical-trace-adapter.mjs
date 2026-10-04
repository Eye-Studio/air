/** Diagnostic fragment tracing only; not a production renderer or GPU benchmark. */
export async function createGlassOpticalTraceView(device,gpu,source){
  const owned=[];let scope=true;
  device.pushErrorScope('validation');
  try{
    const layout=device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'uniform',minBindingSize:80}},
      ...[1,2,3].map(binding=>({binding,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'read-only-storage'}})),
      {binding:4,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'storage',minBindingSize:8192}},
    ]});
    const module=device.createShaderModule({code:source,label:'frozen optical single-ray trace'});
    const info=await module.getCompilationInfo();
    const compileErrors=info.messages.filter(message=>message.type==='error');
    if(compileErrors.length)throw Error(compileErrors.map(message=>`${message.lineNum}:${message.linePos} ${message.message}`).join('\n'));
    const pipeline=await device.createRenderPipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
      vertex:{module,entryPoint:'vsMain'},fragment:{module,entryPoint:'fsMain',targets:[{format:'rgba8unorm'}]},primitive:{topology:'triangle-list'}});
    const uniform=device.createBuffer({size:80,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});owned.push(uniform);
    const trace=device.createBuffer({size:8192,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});owned.push(trace);
    const readback=device.createBuffer({size:8192,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});owned.push(readback);
    const group=device.createBindGroup({layout,entries:[uniform,gpu.field,gpu.status,gpu.components,trace]
      .map((buffer,binding)=>({binding,resource:{buffer}}))});
    scope=false;const error=await device.popErrorScope();if(error)throw Error(error.message);
    let disposed=false;
    return {
      draw(target,parameters){
        if(disposed)throw Error('trace view disposed');
        if(!(parameters instanceof Float32Array)||parameters.length!==20||!parameters.every(Number.isFinite))throw Error('invalid trace camera');
        device.queue.writeBuffer(uniform,0,parameters);device.queue.writeBuffer(trace,0,new Uint8Array(8192));
        const encoder=device.createCommandEncoder();const pass=encoder.beginRenderPass({colorAttachments:[{view:target,loadOp:'clear',storeOp:'store',clearValue:{r:0,g:0,b:0,a:1}}]});
        pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.draw(3);pass.end();device.queue.submit([encoder.finish()]);
        return {completion:device.queue.onSubmittedWorkDone(),measurement:Promise.resolve(null)};
      },
      async readTrace(){
        if(disposed)throw Error('trace view disposed');
        const encoder=device.createCommandEncoder();encoder.copyBufferToBuffer(trace,0,readback,0,8192);
        device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);
        try{return new Float32Array(readback.getMappedRange()).slice();}finally{readback.unmap();}
      },
      async dispose(){if(disposed)return;disposed=true;await device.queue.onSubmittedWorkDone().catch(()=>{});for(const buffer of owned)buffer.destroy();},
    };
  }catch(error){if(scope)await device.popErrorScope().catch(()=>{});for(const buffer of owned)buffer.destroy();throw error;}
}
