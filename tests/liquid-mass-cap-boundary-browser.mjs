import {createMassCapBoundaryFixtures,validateMassCapBoundaryResult} from '../engine/water/mass-cap-boundary-reference.mjs';
const report={phase:'initializing',errors:[]},owned=[];
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
let device,stopped=null,intentional=false;
const fail=e=>{if(stopped)return;stopped=e;report.phase='failed';report.failure=e.message;show();device?.destroy();};
const alive=()=>{if(stopped)throw stopped;};
const watchdog=setTimeout(()=>fail(Error('cap boundary GPU timeout')),45000);
try{
  const adapter=await navigator.gpu?.requestAdapter();alive();if(!adapter)throw Error('WebGPU unavailable');
  device=await adapter.requestDevice();alive();report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  void device.lost.then(info=>{if(!intentional)fail(Error(info.message));});
  device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);fail(e.error);});
  const sources=[];
  for(const name of ['liquid-mass-cap','liquid-mass-cap-ray']){
    const r=await fetch(`../shaders/compute/${name}.wgsl`,{cache:'no-store'});alive();
    if(!r.ok)throw Error(`shader HTTP ${r.status}`);sources.push(await r.text());alive();
  }
  const source=sources.join('\n')+`
@group(0) @binding(0) var<storage,read> boundaryInputs:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> boundaryResults:array<vec4f>;
@compute @workgroup_size(64)
fn probeBoundary(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&boundaryInputs)/4u){return;}
  let j=i*4u;let c=boundaryInputs[j];let p=boundaryInputs[j+1u];
  let r=massCapRayIntervalFromBoundary(c.xyz,c.w,p.w,p.xyz,boundaryInputs[j+2u].xyz,boundaryInputs[j+3u].xyz);
  boundaryResults[j]=vec4f(f32(r.valid),f32(r.hit),f32(r.startsInside),0.0);
  boundaryResults[j+1u]=vec4f(r.enter,r.exit,0.0,0.0);
  boundaryResults[j+2u]=vec4f(r.enterNormal,0.0);boundaryResults[j+3u]=vec4f(r.exitNormal,0.0);
}`;
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source.replaceAll('\r\n','\n')));alive();
  report.shaderHash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  const module=device.createShaderModule({code:source});
  const compilation=await module.getCompilationInfo();alive();
  const errors=compilation.messages.filter(m=>m.type==='error');if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'probeBoundary'}});alive();
  const fixtures=createMassCapBoundaryFixtures(),data=new Float32Array(fixtures.length*16);
  fixtures.forEach((f,i)=>data.set(f.input,i*16));
  const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
  const inputs=buffer(data.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),
    results=buffer(data.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),
    readback=buffer(data.byteLength,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  device.queue.writeBuffer(inputs,0,data);
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[inputs,results].map((buffer,binding)=>({binding,resource:{buffer}}))});
  const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
  pass.dispatchWorkgroups(Math.ceil(fixtures.length/64));pass.end();encoder.copyBufferToBuffer(results,0,readback,0,data.byteLength);
  device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);alive();
  const actual=new Float32Array(readback.getMappedRange().slice(0));readback.unmap();
  fixtures.forEach((f,i)=>{
    const value=actual.slice(i*16,i*16+16);
    try{validateMassCapBoundaryResult(f,value);}catch(error){report.failedFixture={name:f.name,input:[...f.input],actual:[...value]};throw error;}
  });
  report.phase='passed';report.cases=fixtures.length;report.negativeCases=fixtures.filter(f=>f.uncertain).length;
  report.scope='Actual known-boundary cap ray helper; NOT dielectric scene or puddle acceptance';
}catch(e){report.phase='failed';report.failure=e.message;}
finally{clearTimeout(watchdog);intentional=true;device?.destroy();owned.forEach(b=>b.destroy());show();}
