import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildSolarEstimatorFixture} from './helpers/atmosphere-solar-estimator-fixture.mjs';
import {createAtmosphereSolarCycleWGSL} from '../shaders/webgpu/atmosphere-solar-cycle.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export async function run([dawn,out]){
  await mkdir(out);const fixture=await buildSolarEstimatorFixture();
  const entry=`
@group(1) @binding(0) var<storage,read_write> output:array<vec4u>;
@group(1) @binding(1) var<storage,read_write> history:SolarCycleState;
@compute @workgroup_size(1) fn qaSolarCycleMain(){
 u.atmosphereParams=vec4f(0.0,0.0,qaPhysical.atmosphere.y,qaPhysical.atmosphere.x);
 u.atmosphereColor=vec4f(qaPhysical.atmosphere.z);u.sunDirIntensity=qaPhysical.sun;
 qaQueries=0u;var estimate=integrateAtmosphereSolarStratum(qaPhysical.rayDistance.xyz,qaPhysical.rayDistance.w,qaCase.data.y);
 if(qaCase.data.w==1u){estimate.value.scatter=vec3f(3.0e38);}
 if(qaCase.data.w==2u){estimate.value.scatter=vec3f(-1.0);}
 let cycle=accumulateAtmosphereSolarStratum(history,estimate,qaCase.data.y,qaCase.data.z!=0u);
 history=cycle.state;
 output[0]=bitcast<vec4u>(vec4f(cycle.mean,0.0));
 output[1]=bitcast<vec4u>(vec4f(estimate.value.transmission,0.0));
 output[2]=bitcast<vec4u>(vec4f(cycle.state.sum,0.0));
 output[3]=vec4u(cycle.state.mask,select(0u,1u,cycle.accepted),select(0u,1u,cycle.complete),qaQueries);
 output[4]=bitcast<vec4u>(vec4f(estimate.value.scatter,0.0));
 output[5]=vec4u(select(0u,1u,estimate.phaseValid),qaCase.data.y,qaCase.data.z,0x53435943u);
 let reference=integrateAtmosphereSegment(qaPhysical.rayDistance.xyz,qaPhysical.rayDistance.w,false);
 output[6]=bitcast<vec4u>(vec4f(reference.scatter,0.0));
 output[7]=bitcast<vec4u>(vec4f(reference.transmission,0.0));
}
`;
  const code=fixture.selector.selectStageModuleSource(fixture.stageSource+createAtmosphereSolarCycleWGSL()+entry,'qaSolarCycleMain');
  const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v,null,2));
  await save('module.wgsl',code);
  const gate=64*2**-23;await save('protocol.json',{relativeMeanGate:gate,transmissionBitExact:true,
    historyBytes:16,resultBytes:128,scope:'Static GPU storage history across separate submissions, synthetic geometry; no temporal reprojection, random-phase distribution or FPS acceptance'});
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  return withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],errors=[],records=[],failures=[];
    const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
    let closing=false;device.lost.then(info=>{if(!closing)errors.push(info.message);});
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));const watchdog=setTimeout(()=>device.destroy(),30000);
    try{
      device.pushErrorScope('validation');
      const module=device.createShaderModule({code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaSolarCycleMain'}});
      const control=buffer(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),physical=buffer(80,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      const output=buffer(160,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
      const history=buffer(16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC),read=buffer(176,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const g0=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:control}},{binding:1,resource:{buffer:physical}}]});
      const g1=device.createBindGroup({layout:pipeline.getBindGroupLayout(1),entries:[{binding:0,resource:{buffer:output}},{binding:1,resource:{buffer:history}}]});
      async function step(name,input,mask,phase,reset,{accepted,complete,expectedMask,override=0}={}){
        await save(name+'-input.bin',Buffer.from(input.buffer));
        device.queue.writeBuffer(control,0,new Uint32Array([mask,phase,Number(reset),override]));device.queue.writeBuffer(physical,0,input);
        device.queue.writeBuffer(output,0,new Uint32Array(40).fill(0xdeadbeef));
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,g0);pass.setBindGroup(1,g1);pass.dispatchWorkgroups(1);pass.end();
        encoder.copyBufferToBuffer(output,0,read,0,160);encoder.copyBufferToBuffer(history,0,read,160,16);
        device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();await read.mapAsync(GPUMapMode.READ);
        let raw;try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
        await save(name+'.bin',raw);
        const f=(row,k)=>raw.readFloatLE(row*16+k*4),u=(row,k)=>raw.readUInt32LE(row*16+k*4),local=[];
        if(u(3,0)!==expectedMask||u(3,1)!==Number(accepted)||u(3,2)!==Number(complete))local.push('cycle-contract');
        const expectedQueries=phase<12&&input[13]>=.5&&input[19]>0?1:0;
        if(u(3,3)!==expectedQueries)local.push('solar-query-count');
        if(u(5,3)!==0x53435943)local.push('magic');
        for(let k=0;k<3;k++){
          if(!Number.isFinite(f(0,k))||f(0,k)<0)local.push('finite-mean-'+k);
          if(phase<12&&!override&&raw.readUInt32LE(16+k*4)!==raw.readUInt32LE(112+k*4))local.push('transmission-'+k);
          if(complete&&Math.abs(f(0,k)-f(6,k))>Math.abs(f(6,k))*gate)local.push('complete-mean-'+k);
          if(raw.readUInt32LE(160+k*4)!==raw.readUInt32LE(32+k*4))local.push('persistent-sum-'+k);
        }
        if(raw.readUInt32LE(172)!==u(3,0))local.push('persistent-mask');
        for(let i=128;i<160;i+=4)if(raw.readUInt32LE(i)!==0xdeadbeef)local.push('tail-'+i);
        records.push({name,mask,phase,reset,accepted,complete,expectedMask,override,expectedQueries,failures:local});failures.push(...local.map(reason=>name+':'+reason));
      }
      const order=[5,0,7,2,9,4,11,6,1,8,3,10];
      for(const [name,mask,ray]of [['lit',0,[1,0,0]],['mixed',0x555,[.8,.6,0]],['blocked',4095,[.8,-.6,0]]]){
        const input=fixture.inputs.slice();input.set(ray,8);await save(name+'-input.bin',Buffer.from(input.buffer));
        device.queue.writeBuffer(history,0,new Uint32Array(4));let seen=0;
        for(const [index,phase]of order.entries()){
          seen|=1<<phase;await step(name+'-'+index,input,mask,phase,index===0,{accepted:true,complete:index===11,expectedMask:seen});
        }
        await step(name+'-duplicate',input,mask,5,false,{accepted:false,complete:true,expectedMask:4095});
        await step(name+'-invalid',input,mask,12,false,{accepted:false,complete:true,expectedMask:4095});
        await step(name+'-reset',input,mask,3,true,{accepted:true,complete:false,expectedMask:8});
      }
      const previous=(values,mask)=>{
        const data=Float32Array.from([...values,0]);new Uint32Array(data.buffer)[3]=mask;
        device.queue.writeBuffer(history,0,data);
      };
      for(const [name,values,mask]of [['nan-previous',[NaN,0,0],1],['negative-previous',[-1,0,0],1],['mask-previous',[0,0,0],4096]]){
        previous(values,mask);await step(name,fixture.inputs,0,1,false,{accepted:false,complete:false,expectedMask:0});
      }
      previous([3e38,3e38,3e38],1);
      await step('overflow',fixture.inputs,0,1,false,{accepted:false,complete:false,expectedMask:0,override:1});
      previous([0,0,0],1);
      await step('negative-sample',fixture.inputs,0,1,false,{accepted:false,complete:false,expectedMask:1,override:2});
      previous([NaN,0,0],4096);
      await step('reset-corrupt',fixture.inputs,0,2,true,{accepted:true,complete:false,expectedMask:4});
      await step('large-invalid-phase',fixture.inputs,0,0xffffffff,false,{accepted:false,complete:false,expectedMask:4});
      const sunless=fixture.inputs.slice();sunless[19]=0;
      await step('sunless-reset',sunless,0,0,true,{accepted:true,complete:false,expectedMask:1});
      const disabled=fixture.inputs.slice();disabled[13]=0;
      await step('disabled-reset',disabled,0,0,true,{accepted:true,complete:false,expectedMask:1});
      const validation=await device.popErrorScope();if(validation)errors.push(validation.message);
      const report={passed:!failures.length&&!errors.length,records,failures,errors,scope:'Static linear-HDR cycle only; synthetic geometry, no moving-image quality or speed acceptance'};
      await save('report.json',report);
      for(const p of ['shaders/webgpu/atmosphere-solar-cycle.mjs','tools/atmosphere-solar-cycle-gpu.mjs'])await save('source-'+p.replaceAll('/','__'),await readFile(p));
      assert.equal(report.passed,true,JSON.stringify({failures,errors}));return {passed:true,records:records.length,errors};
    }finally{clearTimeout(watchdog);try{await device.queue.onSubmittedWorkDone();}finally{closing=true;owned.reverse().forEach(b=>b.destroy());device.destroy();}}
  });
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv.slice(2)).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});
