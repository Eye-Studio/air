import { createMassCapDrop, packMassCapDropInput,validateMassCapGpuRecord } from '../engine/water/mass-cap-drop.mjs';

const output=document.getElementById('results');
const report={phase:'initializing',errors:[]};
const show=()=>{output.textContent=JSON.stringify(report,null,2);};
let device,intentionalStop=false,stopped=null;const owned=[];
const stopFailure=error=>{if(stopped)return;stopped=error;report.phase='failed';report.failure=error.message;show();device?.destroy();};
const checkAlive=()=>{if(stopped)throw stopped;};
const watchdog=setTimeout(()=>stopFailure(Error('mass cap GPU witness exceeded 30 seconds')),30000);
try{
  const adapter=await navigator.gpu?.requestAdapter();checkAlive();if(!adapter)throw Error('WebGPU unavailable');
  device=await adapter.requestDevice();checkAlive();
  void device.lost.then(info=>{if(!intentionalStop)stopFailure(Error(`GPU device lost: ${info.message}`));});
  device.addEventListener('uncapturederror',event=>{report.errors.push(event.error.message);show();});
  report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  const response=await fetch('../shaders/compute/liquid-mass-cap.wgsl',{cache:'no-store'});
  checkAlive();
  if(!response.ok)throw Error(`mass cap shader HTTP ${response.status}`);
  const core=await response.text();checkAlive();
  const source=core+`
@group(0) @binding(0) var<storage,read> inputs:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(64)
fn probe(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&inputs)/2u){return;}
  let first=inputs[gid.x*2u];
  let drop=massCapReconstruct(first.xyz,first.w,inputs[gid.x*2u+1u].x);
  results[gid.x*2u]=drop;
  var scalar=0.0;
  if(drop.w==1.0){scalar=massCapSample(first.xyz,first.w,drop.x,first.xyz);}
  results[gid.x*2u+1u]=vec4f(scalar,0.0,0.0,0.0);
}`;
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source.replaceAll('\r\n','\n')));checkAlive();
  report.shaderHash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  device.pushErrorScope('validation');
  const module=device.createShaderModule({code:source});
  const compilation=await module.getCompilationInfo();checkAlive();
  const errors=compilation.messages.filter(message=>message.type==='error');
  if(errors.length)throw Error(errors.map(message=>message.message).join('\n'));
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'probe'}});checkAlive();
  const cases=[];
  for(const volume of [1e-18,1e-12,.008**3,1e-4,.01,.5]){
    for(const floor of [0,-.01,1])for(const height of [0,.001,.0032,.006,1]){
      const floorY=Math.fround(floor);
      const center=[Math.fround(.004),Math.fround(floorY+height),Math.fround(.004)];
      cases.push(createMassCapDrop({volumeM3:volume,center,floorY}));
    }
  }
  for(const [center,floorY] of [[[0,4096,0],-4096],[[0,0,0],-4096],[[4096,0,-4096],0]]){
    cases.push(createMassCapDrop({volumeM3:.008**3,center,floorY}));
  }
  const negatives=[new Float32Array([0,-.001,0,0,.008**3,0,0,0]),
    new Float32Array([0,0,0,0,-1,0,0,0]),new Float32Array([0,0,0,0,1,0,0,0])];
  const data=new Float32Array((cases.length+negatives.length)*8);
  cases.forEach((drop,i)=>data.set(packMassCapDropInput(drop),i*8));
  negatives.forEach((input,i)=>data.set(input,(cases.length+i)*8));
  const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
  const inputs=buffer(data.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
  const results=buffer(data.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
  const readback=buffer(results.size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  device.queue.writeBuffer(inputs,0,data);
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[inputs,results].map((b,binding)=>({binding,resource:{buffer:b}}))});
  const encoder=device.createCommandEncoder();const pass=encoder.beginComputePass();
  pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(data.length/8/64));pass.end();
  encoder.copyBufferToBuffer(results,0,readback,0,results.size);device.queue.submit([encoder.finish()]);
  await readback.mapAsync(GPUMapMode.READ);checkAlive();const actual=new Float32Array(readback.getMappedRange().slice(0));readback.unmap();
  const validation=await device.popErrorScope();checkAlive();if(validation)throw Error(validation.message);
  let maxRadiusRelativeError=0,maxIndependentVolumeError=0;
  cases.forEach((drop,i)=>{
    const value=actual.slice(i*8,i*8+4);
    const {radiusError,volumeError}=validateMassCapGpuRecord(drop,value);
    maxRadiusRelativeError=Math.max(maxRadiusRelativeError,radiusError);
    maxIndependentVolumeError=Math.max(maxIndependentVolumeError,volumeError);
    const expectedScalar=Math.min(value[0],Math.fround(drop.height));
    if(actual[i*8+4]!==expectedScalar||!actual.slice(i*8+5,i*8+8).every(v=>v===0))throw Error(`case${i}: scalar agreement fails`);
    if(radiusError>2e-5||volumeError>2e-5)throw Error(`case${i}: CPU mass agreement fails`);
  });
  negatives.forEach((_,i)=>{if(!actual.slice((cases.length+i)*8,(cases.length+i+1)*8).every(v=>v===0))throw Error('invalid drop accepted');});
  report.phase=report.errors.length?'failed':'passed';
  Object.assign(report,{cases:cases.length,negativeCases:negatives.length,maxRadiusRelativeError,maxIndependentVolumeError,
    scope:'Actual shared GPU analytic isolated-drop geometry; NOT merged liquid, rendering, pour or FPS acceptance'});
}catch(error){report.phase='failed';report.failure=error.message;}
finally{clearTimeout(watchdog);intentionalStop=true;device?.destroy();owned.forEach(buffer=>buffer.destroy());show();}
