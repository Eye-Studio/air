import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildSolarEstimatorFixture} from './helpers/atmosphere-solar-estimator-fixture.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export async function run([dawn,out]){
  await mkdir(out);const fixture=await buildSolarEstimatorFixture();
  const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v,null,2));
  await save('module.wgsl',fixture.code);
  const relativeGate=64*2**-23;
  await save('protocol.json',{relativeScatterGate:relativeGate,transmissionBitExact:true,phases:12,
    scope:fixture.scope,records:'reference scatter/T/count then13 phase scatter/T/count-valid-index-magic triplets;32B tail'});
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  return withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],errors=[],cases=[],failures=[];
    const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
    let closing=false;device.lost.then(info=>{if(!closing)errors.push(info.message);});
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));const watchdog=setTimeout(()=>device.destroy(),30000);
    try{
      device.pushErrorScope('validation');
      const module=device.createShaderModule({code:fixture.code});
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaSolarEstimatorMain'}});
      const control=buffer(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),physical=buffer(80,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      const size=fixture.resultBytes+32,output=buffer(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
      const read=buffer(size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const group0=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:control}},{binding:1,resource:{buffer:physical}}]});
      const group1=device.createBindGroup({layout:pipeline.getBindGroupLayout(1),entries:[{binding:0,resource:{buffer:output}}]});
      for(const [name,mask,intensity,enabled,density]of [['lit',0,10,1,1],['blocked',4095,10,1,1],['alternating',0x555,10,1,1],
        ['single-lit',4095^(1<<5),10,1,1],['sunless',0,0,1,1],['disabled',0,10,0,1],['dense',0x555,10,1,100]]){
        const input=fixture.inputs.slice();input[19]=intensity;input[13]=enabled;input[12]=density;
        await save(name+'-input.bin',Buffer.from(input.buffer));
        device.queue.writeBuffer(control,0,new Uint32Array([mask,0,0,0]));device.queue.writeBuffer(physical,0,input);
        device.queue.writeBuffer(output,0,new Uint32Array(size/4).fill(0xdeadbeef));
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
        pass.setPipeline(pipeline);pass.setBindGroup(0,group0);pass.setBindGroup(1,group1);pass.dispatchWorkgroups(1);pass.end();
        encoder.copyBufferToBuffer(output,0,read,0,size);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
        await read.mapAsync(GPUMapMode.READ);let raw;try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
        await save(name+'-result.bin',raw);
        const f=(row,k)=>raw.readFloatLE(row*16+k*4),u=(row,k)=>raw.readUInt32LE(row*16+k*4),local=[];
        const queryExpected=intensity>0&&enabled>0;
        if(u(2,0)!==(queryExpected?12:0))local.push('reference-query-count');
        for(let phase=0;phase<13;phase++){
          if(u(5+phase*3,0)!==(phase<12&&queryExpected?1:0)||u(5+phase*3,1)!==Number(phase<12))local.push('phase-contract-'+phase);
          if(u(5+phase*3,2)!==phase||u(5+phase*3,3)!==0x534f4c52)local.push('phase-identity-'+phase);
          if(phase<12)for(let k=0;k<3;k++)if(u(4+phase*3,k)!==u(1,k))local.push('transmission-'+phase+'-'+k);
          for(let k=0;k<3;k++){
            const scatter=f(3+phase*3,k),transmission=f(4+phase*3,k);
            if(!Number.isFinite(scatter)||scatter<0||!Number.isFinite(transmission)||transmission<0||transmission>1)local.push('finite-'+phase+'-'+k);
            if((phase===12||!queryExpected||(mask&(1<<phase))!==0)&&scatter!==0)local.push('zero-'+phase+'-'+k);
            if(phase===12&&transmission!==1)local.push('invalid-identity-'+k);
          }
        }
        const scatter=[];
        for(let k=0;k<3;k++){
          const reference=f(0,k),mean=Array.from({length:12},(_,phase)=>f(3+phase*3,k)).reduce((s,v)=>s+v,0)/12;
          scatter.push({reference,mean});
          if(!Number.isFinite(mean)||mean<0||Math.abs(mean-reference)>Math.abs(reference)*relativeGate)local.push('scatter-mean-'+k);
        }
        for(let i=fixture.resultBytes;i<size;i+=4)if(raw.readUInt32LE(i)!==0xdeadbeef)local.push('tail-'+i);
        failures.push(...local.map(reason=>name+':'+reason));cases.push({name,mask,queryExpected,scatter,failures:local});
      }
      const validation=await device.popErrorScope();if(validation)errors.push(validation.message);
      const report={passed:failures.length===0&&errors.length===0,cases,failures,errors,scope:fixture.scope};
      await save('report.json',report);
      for(const p of ['shaders/webgpu/atmosphere-solar-estimator.mjs','tools/helpers/atmosphere-solar-estimator-fixture.mjs','tools/atmosphere-solar-estimator-gpu.mjs'])
        await save('source-'+p.replaceAll('/','__'),await readFile(p));
      assert.equal(report.passed,true,JSON.stringify({failures,errors}));return {passed:report.passed,cases:cases.length,errors};
    }finally{clearTimeout(watchdog);try{await device.queue.onSubmittedWorkDone();}finally{closing=true;owned.reverse().forEach(b=>b.destroy());device.destroy();}}
  });
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv.slice(2)).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});
