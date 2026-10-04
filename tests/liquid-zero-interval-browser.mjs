const output=document.getElementById('results'),report={phase:'initializing',errors:[]};let device;const owned=[];
const ro=[.5,.5,.5],rd=[1,0,0],lo=[0,0,0],hi=[1,1,1];
const constant=n=>Array(8).fill(n);
const fixtures=[
  {name:'negative-value',dens:constant(-1),expected:1},
  {name:'positive-value',dens:constant(1),expected:1},
  {name:'exact-interface',dens:[-.5,.5,-.5,.5,-.5,.5,-.5,.5],expected:0},
  {name:'uncertain-interface',dens:[-.5,.5000001,-.5,.5000001,-.5,.5000001,-.5,.5000001],expected:0},
  {name:'iso-not-zero',dens:constant(.5),iso:.5,expected:0},
  {name:'tiny-density',dens:constant(1e-25),expected:0},
  {name:'collapsed-cell',dens:constant(1),hi:[0,1,1],expected:0},
  {name:'subnormal-coordinate-counterexample',ro:[1.5*2**-126,.5,.5],rd:[0,0,0],
    lo:[2**-126,0,0],hi:[2*2**-126,1,1],dens:[-1,1,-1,1,-1,1,-1,1],expected:0},
  {name:'subnormal-endpoint',t:2**-130,dens:constant(1),expected:0},
  {name:'amplified-subnormal-direction',ro:[0,.5,.5],rd:[2**-127,0,0],t:2**96,
    lo:[0,0,0],hi:[2**-30,1,1],dens:[-1,1,-1,1,-1,1,-1,1],expected:0},
  {name:'unequal-normal-endpoints',t:1,tHi:1+2**-23,dens:constant(1),expected:0},
  {name:'unequal-subnormal-endpoints',t:0,tHi:2**-130,dens:constant(1),expected:0},
  {name:'nonfinite-density',dens:constant(Infinity),expected:0},
  {name:'uncertain-large-coordinate',ro:[1e8,1e8,1e8],lo:[1e8,1e8,1e8],hi:[1e8+16,1e8+16,1e8+16],dens:constant(1),expected:0},
  {name:'observed-glass-endpoint',ro:[-.09592899680137634,-.0049087852239608765,.05283999443054199],
    rd:[.730819582939148,.4553490877151489,-.50848788022995],t:.13126221299171448,
    lo:[0,.04800000227987766,-.01600000075995922],hi:[.00800000037997961,.0560000017285347,-.00800000037997961],
    dens:[-.007766353897750378,-.004555181600153446,-.005380681715905666,-.001679880078881979,
      -.006435022689402103,-.0026728115044534206,-.004395362921059132,.0006594914011657238],expected:1},
];
try{
  const adapter=await navigator.gpu?.requestAdapter();if(!adapter)throw Error('WebGPU unavailable');device=await adapter.requestDevice();
  device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
  const source=window.EngineShaderChunks.webgpuRay.createRayLiquidWGSL()+window.EngineShaderChunks.webgpuRay.createRayLiquidSparseWGSL()+`
@group(0) @binding(0) var<storage,read> liquidField:array<vec4f>;
@group(0) @binding(1) var<storage,read> inputs:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id:vec3u){
 let base=id.x*6u;if(base+5u>=arrayLength(&inputs)){return;}
 let d0=inputs[base+4u];let d1=inputs[base+5u];
 let dens=array<f32,8>(d0.x,d0.y,d0.z,d0.w,d1.x,d1.y,d1.z,d1.w);
 let proof=bitcast<u32>(inputs[base].w)==bitcast<u32>(inputs[base+2u].w)
   && sparseZeroIntervalExcludesIso(inputs[base].xyz,inputs[base+1u].xyz,inputs[base].w,
   inputs[base+2u].xyz,inputs[base+3u].xyz,inputs[base+1u].w,dens);
 results[id.x]=vec4f(select(0.0,1.0,proof),0.0,0.0,0.0);
}`;
  const module=device.createShaderModule({code:source});
  const info=await module.getCompilationInfo();if(info.messages.some(m=>m.type==='error'))throw Error(info.messages.map(m=>m.message).join('\n'));
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
  const packed=new Float32Array(fixtures.flatMap(f=>[...(f.ro??ro),f.t??0,...(f.rd??rd),f.iso??0,...(f.lo??lo),f.tHi??f.t??0,...(f.hi??hi),0,...f.dens]));
  const input=device.createBuffer({size:packed.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});owned.push(input);device.queue.writeBuffer(input,0,packed);
  const size=fixtures.length*16,result=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});owned.push(result);
  const read=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});owned.push(read);
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:1,resource:{buffer:input}},{binding:2,resource:{buffer:result}}]});
  const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(fixtures.length);pass.end();
  encoder.copyBufferToBuffer(result,0,read,0,size);device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
  try{const values=new Float32Array(read.getMappedRange());report.results=fixtures.map((f,i)=>{
    const actual=values[4*i];if(actual!==f.expected)throw Error(`${f.name}: ${actual} != ${f.expected}`);return {name:f.name,certified:actual};
  });}finally{read.unmap();}
  await device.queue.onSubmittedWorkDone();report.phase=report.errors.length?'failed':'passed';
  report.scope='Actual zero-interval exclusion helper; not full DDA/optics or pooling acceptance';
}catch(error){report.phase='failed';report.failure=error.message;}
finally{for(const b of owned)b.destroy();device?.destroy();output.textContent=JSON.stringify(report,null,2);}
