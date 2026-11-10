import assert from 'node:assert/strict';
import {writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createSecondaryWaterAirFixture} from './helpers/secondary-water-air-fixture.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

async function run(dawn,destination){
  const out=resolve(destination);await mkdir(out);const pins={};
  const save=async(name,input)=>{
    const bytes=typeof input==='string'?Buffer.from(input):ArrayBuffer.isView(input)
      ?Buffer.from(input.buffer,input.byteOffset,input.byteLength):Buffer.from(JSON.stringify(input,null,2));
    await writeFile(join(out,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};
  };
  const fixture=await createSecondaryWaterAirFixture();
  for(const [name,source]of Object.entries(fixture.sources))await save(name+'.wgsl',source);
  await save('cases.json',fixture.cases);await save('canonical.json',fixture.canonical);
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const errors=[],results={},compiles=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],own=x=>(owned.push(x),x);let closing=false;
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    device.addEventListener('uncapturederror',event=>errors.push(event.error.message));
    try{
      device.pushErrorScope('validation');
      const uniform=own(device.createBuffer({size:96,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
      const output=own(device.createBuffer({size:32,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));
      const readback=own(device.createBuffer({size:32,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform'}},
        {binding:1,visibility:4,buffer:{type:'storage'}}]});
      const group=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:uniform}},{binding:1,resource:{buffer:output}}]});
      const pipelines={};
      for(const [name,code]of Object.entries(fixture.sources)){
        const module=device.createShaderModule({code}),start=performance.now();
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        pipelines[name]=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
          compute:{module,entryPoint:'wetMain'}});compiles.push({name,ms:performance.now()-start});
      }
      for(const c of fixture.cases){
        const frames=fixture.frames(c);results[c.name]={};
        for(const [name,pipeline]of Object.entries(pipelines)){
          const frame=name==='reference'?frames.reference:frames.actual;
          await save(c.name+'-'+name+'-frame.bin',frame);device.queue.writeBuffer(uniform,0,frame);
          device.queue.writeBuffer(output,0,new Uint32Array(8).fill(0x7fc00000));
          const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
          pass.dispatchWorkgroups(1);pass.end();encoder.copyBufferToBuffer(output,0,readback,0,32);device.queue.submit([encoder.finish()]);
          await readback.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(readback.getMappedRange().slice(0));readback.unmap();
          await save(c.name+'-'+name+'.bin',bytes);
          results[c.name][name]=Array.from({length:8},(_,i)=>bytes.readFloatLE(i*4));
        }
        const {corrected,reference,original}=results[c.name];
        for(const values of [original,corrected,reference])assert.ok(values.every(v=>Number.isFinite(v)&&v>=0));
        // Reference raw sky uses its relocated camera; compare composed RGB only.
        for(let i=0;i<4;i++)assert.equal(corrected[i],reference[i],c.name+' channel '+i);
        assert.equal(corrected.slice(0,3).some((v,i)=>v!==original[i]),c.changed??false,c.name);
      }
      assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
    }finally{await device.queue.onSubmittedWorkDone();owned.reverse().forEach(x=>x.destroy());closing=true;device.destroy();await lost;}
  });
  await save('report.json',{passed:true,results,errors,compiles,pins,
    scope:'Canonical wet Glass sky light, Beer paths, Fresnel/terminal weighting and finite air; manually authored private records, NOT geometric expansion/full water frame/FPS'});
}
const [dawn,destination,child]=process.argv.slice(2);
if(child==='child')await run(dawn,destination);
else{
  assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
    {deadlineMs:90000,onOutput(stream,data){logs[stream].push(data);}});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
