import {createMassCapRayFixtures,validateMassCapRayResult,massCapRayReference} from '../engine/water/mass-cap-ray-reference.mjs';
const report={phase:'initializing',errors:[]},owned=[];
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
let device,stopped=null,intentional=false;
const fail=e=>{if(stopped)return;stopped=e;report.phase='failed';report.failure=e.message;show();device?.destroy();};
const alive=()=>{if(stopped)throw stopped;};
const timer=setTimeout(()=>fail(Error('ray GPU witness timeout')),30000);
try{
  const adapter=await navigator.gpu?.requestAdapter();alive();if(!adapter)throw Error('WebGPU unavailable');
  device=await adapter.requestDevice();alive();
  void device.lost.then(info=>{if(!intentional)fail(Error(info.message));});
  device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);fail(e.error);});
  let source='';
  for(const file of ['liquid-mass-cap.wgsl','liquid-mass-cap-ray.wgsl']){
    const r=await fetch(`../shaders/compute/${file}`,{cache:'no-store'});alive();
    if(!r.ok)throw Error(`shader HTTP ${r.status}`);source+=await r.text();alive();
  }
  source+=`
@group(0) @binding(0) var<storage,read> inputs:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> output:array<vec4f>;
@compute @workgroup_size(64)
fn probe(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x*4u;if(i+3u>=arrayLength(&inputs)){return;}
  let a=inputs[i];let b=inputs[i+1u];let c=inputs[i+2u];let d=inputs[i+3u];
  let hit=massCapRayInterval(a.xyz,a.w,b.w,b.xyz,c.xyz,c.w,d.x);
  output[i]=vec4f(f32(hit.valid),f32(hit.hit),f32(hit.startsInside),0.0);
  output[i+1u]=vec4f(hit.enter,hit.exit,0.0,0.0);
  output[i+2u]=vec4f(hit.enterNormal,0.0);output[i+3u]=vec4f(hit.exitNormal,0.0);
}
@compute @workgroup_size(64)
fn compensationProbe(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x*4u;if(i+3u>=arrayLength(&inputs)){return;}
  let a=inputs[i];let b=inputs[i+1u];let c=inputs[i+2u];
  // Packed ABI: a.w is floorY; b.w is the sphere radius.
  output[i]=vec4f(select(0.0,1.0,massCapRayCompensatedMiss(a.xyz,b.w,b.xyz,c.xyz)),0.0,0.0,0.0);
}`;
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source.replaceAll('\r\n','\n')));alive();
  report.shaderHash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  device.pushErrorScope('validation');
  const module=device.createShaderModule({code:source});
  const info=await module.getCompilationInfo();alive();
  const errors=info.messages.filter(x=>x.type==='error');if(errors.length)throw Error(errors.map(x=>x.message).join('\n'));
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'probe'}});alive();
  const fixtures=createMassCapRayFixtures(),data=new Float32Array(fixtures.length*16);
  fixtures.forEach((f,i)=>data.set(f.input,i*16));
  const buffer=usage=>{const b=device.createBuffer({size:data.byteLength,usage});owned.push(b);return b;};
  const input=buffer(GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),
    output=buffer(GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),
    readback=buffer(GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  device.queue.writeBuffer(input,0,data);
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[input,output].map((b,binding)=>({binding,resource:{buffer:b}}))});
  const e=device.createCommandEncoder(),p=e.beginComputePass();p.setPipeline(pipeline);p.setBindGroup(0,group);
  p.dispatchWorkgroups(Math.ceil(fixtures.length/64));p.end();e.copyBufferToBuffer(output,0,readback,0,data.byteLength);
  device.queue.submit([e.finish()]);await readback.mapAsync(GPUMapMode.READ);alive();
  const actual=new Float32Array(readback.getMappedRange().slice(0));readback.unmap();
  const validation=await device.popErrorScope();alive();if(validation)throw Error(validation.message);
  fixtures.forEach((f,i)=>validateMassCapRayResult(f,actual.slice(i*16,(i+1)*16)));
  const compensation=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'compensationProbe'}});alive();
  const compensationGroup=device.createBindGroup({layout:compensation.getBindGroupLayout(0),entries:[input,output].map((b,binding)=>({binding,resource:{buffer:b}}))});
  const ce=device.createCommandEncoder(),cp=ce.beginComputePass();cp.setPipeline(compensation);cp.setBindGroup(0,compensationGroup);
  cp.dispatchWorkgroups(Math.ceil(fixtures.length/64));cp.end();ce.copyBufferToBuffer(output,0,readback,0,data.byteLength);
  device.queue.submit([ce.finish()]);await readback.mapAsync(GPUMapMode.READ);alive();
  try{
    const values=new Float32Array(readback.getMappedRange());report.compensatedControls={tested:fixtures.length,refinedMisses:0};
    fixtures.forEach((f,i)=>{
      const flag=values[i*16],expected=massCapRayReference(f.input);
      if(flag!==0&&flag!==1)throw Error(`${f.name}: nonfinite compensation flag`);
      if(flag===1){
        if(!expected.valid||expected.hit||expected.startsInside||f.name==='tangent')throw Error(`${f.name}: compensation hid an interface`);
        report.compensatedControls.refinedMisses++;
      }
      if(f.name.startsWith('observed-near-tangent-miss-')&&flag!==1)throw Error(`${f.name}: witness not refined`);
      if(f.name.startsWith('compensation-out-of-band-')&&flag!==0)throw Error(`${f.name}: range gate bypassed`);
    });
  }finally{readback.unmap();}
  report.cases=fixtures.length;report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  report.phase='passed';report.scope='Actual GPU isolated cap ray intervals/normals; NOT dielectric rendering or puddle acceptance';show();
}catch(e){fail(e);}
finally{clearTimeout(timer);intentional=true;device?.destroy();owned.forEach(b=>b.destroy());}
