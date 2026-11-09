import assert from 'node:assert/strict';

/** Diagnostic alternate point-sky graph; the caller owns all queue-fenced resources. */
export function createIndirectSkyReferenceRunner({device,definition,pipelines,resources,buffer,uniform,own,config,save}) {
  const rw=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
  const rays=buffer(128,rw),radiance=buffer(64,rw);
  resources.set('skyRef-diagnosticRays',rays);resources.set('skyRef-radiance',radiance);
  resources.set('skyRef-config',uniform(config));
  const table=own(device.createTexture({size:[2,2],format:'rgba32float',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
  resources.set('skyRef-output',table.createView());
  const counts=[['first',4],['volume',48]];
  for(const [name,count] of counts) {
    resources.set('skyRef-'+name+'Queries',buffer(count*32,rw));
    resources.set('skyRef-'+name+'Results',buffer(count*4,rw));
    resources.set('skyRef-'+name+'Ready',buffer(count*4,rw));
    resources.set('skyRef-'+name+'Admission',uniform(new Uint32Array([count,1,2,2])));
  }
  const groups=new Map(definition.stages.map(s=>[s.id,s.bindGroups.map((layout,i)=>device.createBindGroup({
    layout:pipelines.get(s.id).getBindGroupLayout(i),entries:layout.entries.map(e=>{
      const role=s.resources[`${i}:${e.binding}`],value=resources.get(role);assert.ok(value,role);
      return {binding:e.binding,resource:e.buffer?{buffer:value}:value};
    })}))]));
  const read=buffer(64,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  const poison=buffer(new Uint32Array(128).fill(0x7fc0a111),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
  return {async run(lanes,mode) {
    const inputs=new Float32Array(32);
    for(const [i,lane] of lanes.entries())inputs.set([...lane.origin,...lane.direction],i*8);
    device.pushErrorScope('validation');
    device.queue.writeBuffer(rays,0,inputs);
    device.queue.writeBuffer(radiance,0,new Uint32Array(16).fill(0x7fc0a111));
    const encoder=device.createCommandEncoder();
    encoder.copyBufferToTexture({buffer:poison,bytesPerRow:256},{texture:table},[2,2]);
    for(const [name,count] of counts) {
      encoder.clearBuffer(resources.get('skyRef-'+name+'Ready'));
      encoder.clearBuffer(resources.get('skyRef-'+name+'Queries'));
      device.queue.writeBuffer(resources.get('skyRef-'+name+'Results'),0,new Uint32Array(count).fill(0x7fc0a111));
    }
    for(const stage of definition.stages) {
      const pass=encoder.beginComputePass();pass.setPipeline(pipelines.get(stage.id));
      groups.get(stage.id).forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(1);pass.end();
    }
    encoder.copyBufferToBuffer(radiance,0,read,0,64);
    device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
    const validation=await device.popErrorScope();
    await save('smoke-'+mode+'-sky-validation.json',{message:validation?.message??null});assert.equal(validation,null);
    await read.mapAsync(GPUMapMode.READ);let values;
    try {values=Array.from(new Float32Array(read.getMappedRange().slice(0)));}finally{read.unmap();}
    await save('smoke-'+mode+'-sky-reference.json',{inputWords:Array.from(new Uint32Array(inputs.buffer)),
      config:Array.from(config),output:values.map(v=>Number.isNaN(v)?'NaN':v)});
    return values;
  }};
}
