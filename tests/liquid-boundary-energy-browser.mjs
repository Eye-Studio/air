import {createBoundaryEnergyFixtures,validateBoundaryEnergyResult} from './boundary-energy-fixtures.mjs';
import {createBoundaryEnergyCsrFixtures,validateBoundaryEnergyCsrResult,createCapturedBoundaryEnergyCsrFixture} from './boundary-energy-csr-fixtures.mjs';
import {assembleBoundaryEnergyCsr} from '../engine/water/boundary-energy-csr-source.mjs';
import {createLiquidBoundaryEnergyGpu} from '../rhi/liquid-boundary-energy-gpu.mjs';
const indexed=new URL(location.href).searchParams.has('csr');
const rhi=indexed&&new URL(location.href).searchParams.has('rhi');
const profile=rhi&&new URL(location.href).searchParams.has('gpuProfile');
const report={phase:'initializing',errors:[],cases:[]};
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
let device,boundaryGpu,stopped=false,intentional=false;
const buffers=new Set();
const fail=e=>{if(stopped)return;stopped=true;report.phase='failed';report.failure=e.message;show();device?.destroy();};
const alive=()=>{if(stopped)throw Error('GPU test stopped');};
const timer=setTimeout(()=>fail(Error('boundary energy GPU timeout')),60000);
try{
  const adapter=await navigator.gpu?.requestAdapter();alive();if(!adapter)throw Error('WebGPU unavailable');
  const timestamps=profile&&adapter.features.has('timestamp-query');
  device=await adapter.requestDevice({requiredFeatures:timestamps?['timestamp-query']:[]});alive();
  report.gpuTimestampQueries=timestamps;
  device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);fail(e.error);});
  void device.lost.then(info=>{if(!intentional)fail(Error(info.message));});
  const response=await fetch('../shaders/compute/liquid-surface-energy-boundary.wgsl',{cache:'no-store'});
  if(!response.ok)throw Error(`boundary shader HTTP ${response.status}`);
  const original=await response.text();alive();
  const source=indexed?assembleBoundaryEnergyCsr(original):original;
  report.indexed=indexed;
  report.rhi=rhi;
  report.shaderHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source))),n=>n.toString(16).padStart(2,'0')).join('');
  device.pushErrorScope('validation');
  const module=device.createShaderModule({code:source});
  const messages=await module.getCompilationInfo();alive();
  const errors=messages.messages.filter(m=>m.type==='error');if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
  const types=['uniform','read-only-storage','storage','storage','storage','storage','read-only-storage'];
  if(indexed)types.push('read-only-storage','read-only-storage');
  const entries=types.map((type,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,
    buffer:{type,minBindingSize:binding===0?64:binding>=7?4:16}}));
  const bindLayout=device.createBindGroupLayout({entries});
  const layout=device.createPipelineLayout({bindGroupLayouts:[bindLayout]});
  const pipelines=[];
  for(const entryPoint of ['clearSurfaceTension','densitySurfaceTension','forceSurfaceTension','publishSurfaceTension']){
    pipelines.push(await device.createComputePipelineAsync({layout,compute:{module,entryPoint}}));alive();
  }
  const pipelineError=await device.popErrorScope();if(pipelineError)throw Error(pipelineError.message);
  if(rhi)boundaryGpu=await createLiquidBoundaryEnergyGpu(device,original,{capacity:65536});
  report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  report.phase='computing';show();
  const fixtures=indexed?createBoundaryEnergyCsrFixtures():createBoundaryEnergyFixtures();
  if(indexed&&new URL(location.href).searchParams.has('captured'))fixtures.push(await createCapturedBoundaryEnergyCsrFixture());
  if(profile){
    if(!timestamps)throw Error('GPU timestamp feature unavailable');
    const captured=fixtures.find(f=>f.snapshotHash);if(!captured)throw Error('profiling requires captured fixture');
    fixtures.splice(0,fixtures.length,...Array(35).fill(captured));
  }
  for(const fixture of fixtures){
    device.pushErrorScope('validation');
    let fixtureScopeOpen=true;
    const owned=[];
    const buffer=(size,usage,data)=>{
      const b=device.createBuffer({size,usage});owned.push(b);buffers.add(b);
      if(data)device.queue.writeBuffer(b,0,data);return b;
    };
    try{
      const size=fixture.positions.byteLength;
      const rw=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
      const bindings=[
        buffer(64,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,fixture.uniform),
        buffer(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,fixture.positions),
        buffer(size,rw),buffer(size,rw),buffer(16,rw,new Uint32Array([99,99,99,99])),
        buffer(size,rw,fixture.initial),buffer(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,fixture.frozen),
      ];
      if(indexed)for(const data of [fixture.offsets,fixture.neighbors])
        bindings.push(buffer(Math.max(4,data.byteLength),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,
          data.length?data:new Uint32Array(1)));
      const readback=buffer(size+16+(timestamps?64:0),GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      const queries=timestamps?device.createQuerySet({type:'timestamp',count:8}):null;
      if(queries)owned.push(queries);
      const resolve=timestamps?buffer(64,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC):null;
      const timestampWrites=queries?Array.from({length:4},(_,i)=>({querySet:queries,
        beginningOfPassWriteIndex:i*2,endOfPassWriteIndex:i*2+1})):undefined;
      const group=device.createBindGroup({layout:bindLayout,entries:bindings.map((b,binding)=>({binding,resource:{buffer:b}}))});
      const encoder=device.createCommandEncoder();
      // Four separate passes establish storage visibility and the final decision.
      let rhiStage;
      if(rhi){
        rhiStage=boundaryGpu.encode(encoder,{parameters:fixture.uniform,positions:bindings[1],
          published:bindings[5],frozen:bindings[6],offsets:bindings[7],neighbors:bindings[8],timestampWrites});
        for(const uniform of rhiStage.uniforms){owned.push(uniform);buffers.add(uniform);}
      }else for(const pipeline of pipelines){
        const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
        pass.dispatchWorkgroups(Math.max(1,Math.ceil(size/16/64)));pass.end();
      }
      encoder.copyBufferToBuffer(bindings[5],0,readback,0,size);
      if(rhi&&new URL(location.href).searchParams.has('validationNegative'))
        encoder.copyBufferToBuffer(bindings[5],0,readback,0,size+16);
      encoder.copyBufferToBuffer(rhiStage?.status??bindings[4],0,readback,size,16);
      if(queries){encoder.resolveQuerySet(queries,0,8,resolve,0);encoder.copyBufferToBuffer(resolve,0,readback,size+16,64);}
      device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);alive();
      let actual,status,gpuMs;
      try{
        actual=new Float32Array(readback.getMappedRange(0,size).slice(0));
        status=new Uint32Array(readback.getMappedRange(size,16).slice(0));
        if(queries){const times=new BigUint64Array(readback.getMappedRange(size+16,64).slice(0));
          gpuMs=Array.from({length:4},(_,i)=>{if(times[i*2+1]<times[i*2])throw Error('invalid timestamp order');
            return Number(times[i*2+1]-times[i*2])/1e6;});}
      }finally{readback.unmap();}
      const validation=await device.popErrorScope();fixtureScopeOpen=false;
      if(validation){report.errors.push(validation.message);throw Error(validation.message);}
      (indexed?validateBoundaryEnergyCsrResult:validateBoundaryEnergyResult)(fixture,actual,status);
      let maxError=0;for(let i=0;i<actual.length;i++)maxError=Math.max(maxError,Math.abs(actual[i]-fixture.expected[i]));
      report.cases.push({name:fixture.name,particles:fixture.total,rollback:fixture.expectFailure,status:[...status],maxForceErrorN:maxError,
        ...(fixture.snapshotHash?{snapshotHash:fixture.snapshotHash,frame:fixture.frame}: {})});
      if(gpuMs)report.cases.at(-1).gpuPhaseMs=gpuMs;
      show();
    }catch(error){
      if(fixtureScopeOpen){
        fixtureScopeOpen=false;
        const validation=await device.popErrorScope();
        if(validation){report.errors.push(validation.message);throw Error(`${error.message}; GPU: ${validation.message}`);}
      }
      throw error;
    }finally{for(const b of owned){b.destroy();buffers.delete(b);}}
  }
  report.phase='passed';
  if(profile){
    const totals=report.cases.slice(5).map(c=>c.gpuPhaseMs.reduce((s,v)=>s+v,0)).sort((a,b)=>a-b);
    report.gpuTiming={warmup:5,samples:totals.length,medianMs:totals[Math.floor(totals.length/2)],
      p95Ms:totals[Math.ceil(totals.length*.95)-1],scope:'Four GPU force phases only, excludes host CSR/upload/readback and gameplay'};
  }
  report.scope='Actual shared WGSL forces and reaction/rollback fixtures; NOT wetting solver, puddle, contact angle or gameplay FPS acceptance';
  show();
}catch(e){fail(e);}
finally{clearTimeout(timer);intentional=true;for(const b of buffers)b.destroy();boundaryGpu?.destroy();device?.destroy();}
