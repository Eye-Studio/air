const output=document.getElementById('results'),report={phase:'loading',errors:[]};let device;const owned=[];
const witness=[2.6193447411060333e-10,.0009376184898428619,.000036419172829482704,3.5364973882678896e-7];
const cases=[
  ['observed-forward-positive',witness,0],['observed-forward-negative',witness.map(n=>-n),0],
  ['negative-double',[0,4,4,1],0],['negative-double-inverted',[0,-4,-4,-1],0],
  ['zero-linear-positive',[0,0,1,1],0],['zero-linear-negative',[0,0,-1,-1],0],
  ['linear-crossing',[0,-.25,1,0],1,.25],['inverted-linear',[0,.25,-1,0],1,.25],
  ['two-forward-roots',[0,.1875,-1,1],1,.25],['inverted-two-roots',[0,-.1875,1,-1],1,.25],
  ['large-two-roots',[0,1.875e19,-1e20,1e20],1,.25],
  ['small-two-roots',[0,1.5e-20,-8e-20,8e-20],1,.25],
  ['observed-contact-beyond-cell',[1.178705133497715e-9,-.001498568570241332,.000059930040151812136,-5.991769285174087e-7],0],
  ['double-beyond-cell',[0,4,-4,1],0],
  ['constant',[0,1,0,0],0],['flat',[0,0,0,0],-1],['tiny-flat',[0,1e-22,0,0],-1],
  ['positive-double-contact',[0,.25,-1,1],-1],
  ['rounded-zero-crossings',[0,.25+2**-25,-1,1-2**-23],-1],
  ['lost-normalized-degree',[0,1e-10,-1e20,1e20],-1],
  ['uncertain-forward-contact',[0,Math.fround(.25+2**-24),-1,1],-1],
  ['negative-contact-certified',[0,Math.fround(.25+2**-24),1,1],0],
  ['nonfinite',[0,Infinity,0,0],-1],
];
try{
  const adapter=await navigator.gpu?.requestAdapter();if(!adapter)throw Error('WebGPU unavailable');device=await adapter.requestDevice();
  device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
  const source=`@group(0) @binding(0) var<storage,read> liquidField:array<vec4f>;\n`
    +window.EngineShaderChunks.webgpuRay.createRayLiquidWGSL()+`
@group(0) @binding(1) var<storage,read> cases:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&cases)){return;}let root=liquidSolveAfterKnownOrigin(cases[id.x]);
  results[id.x]=vec4f(root,select(select(1.0,0.0,root>1.0e29),-1.0,root<0.0),0.0,0.0);
}`;
  report.shaderHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source))),n=>n.toString(16).padStart(2,'0')).join('');
  device.pushErrorScope('validation');
  const module=device.createShaderModule({code:source}),pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
  const input=device.createBuffer({size:cases.length*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});owned.push(input);
  const result=device.createBuffer({size:cases.length*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});owned.push(result);
  const read=device.createBuffer({size:cases.length*16,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});owned.push(read);
  device.queue.writeBuffer(input,0,new Float32Array(cases.flatMap(c=>c[1])));
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:1,resource:{buffer:input}},{binding:2,resource:{buffer:result}}]});
  const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(cases.length);pass.end();
  encoder.copyBufferToBuffer(result,0,read,0,cases.length*16);device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
  try{
    const values=new Float32Array(read.getMappedRange());report.results=[];
    for(let i=0;i<cases.length;i++){
      const [name,,expected,root]=cases[i],actual=values[i*4+1];
      if(!Number.isFinite(values[i*4])||actual!==expected||(root!==undefined&&Math.abs(values[i*4]-root)>1e-6))throw Error(`fixture ${name} expected ${expected}/${root}, got ${actual}/${values[i*4]}`);
      report.results.push({name,classification:actual,root:values[i*4]});
    }
  }finally{read.unmap();}
  const error=await device.popErrorScope();if(error)throw Error(error.message);
  report.phase=report.errors.length?'failed':'passed';report.scope='Actual shared known-origin polynomial solver; not full liquid optics acceptance';
}catch(error){report.phase='failed';report.failure=error.message;}
finally{for(const buffer of owned)buffer.destroy();device?.destroy();output.textContent=JSON.stringify(report,null,2);}
