import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createSolarCycleHistory} from '../rhi/solar-cycle-history.mjs';
import {createAtmosphereSolarCycleWGSL} from '../shaders/webgpu/atmosphere-solar-cycle.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export async function run([dawn,out]) {
  await mkdir(out);
  const code=`struct AtmosphereTransport {scatter:vec3f,transmission:vec3f,}
struct AtmosphereSolarEstimate {value:AtmosphereTransport,phaseValid:bool,}
${createAtmosphereSolarCycleWGSL()}
@group(0) @binding(0) var<uniform> frame:vec4u;
@group(0) @binding(1) var<storage,read> previous:array<SolarCycleState>;
@group(0) @binding(2) var<storage,read_write> next:array<SolarCycleState>;
@compute @workgroup_size(1) fn main(@builtin(global_invocation_id) gid:vec3u){
 let index=gid.x;
 if(frame.z!=0u){next[index]=previous[index];return;}
 let value=vec3f(f32(frame.x+1u),f32(index+1u),0.0);
 let estimate=AtmosphereSolarEstimate(AtmosphereTransport(value,vec3f(1.0)),true);
 next[index]=accumulateAtmosphereSolarStratum(previous[index],estimate,frame.x,frame.y!=0u).state;
}`;
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  return withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),errors=[],records=[];
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const owner=createSolarCycleHistory(device,{width:2,height:3});
    const read=device.createBuffer({size:96,usage:1|8});
    const watchdog=setTimeout(()=>device.destroy(),30000);
    try {
      device.pushErrorScope('validation');
      const module=device.createShaderModule({code});
      assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[owner.layout]}),compute:{module,entryPoint:'main'}});
      assert.equal(await device.popErrorScope(),null);
      const key=new Uint8Array([1]);
      const encode=(encoder,identity)=>owner.encode(encoder,identity,({bindGroup,next})=>{
        const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,bindGroup);pass.dispatchWorkgroups(6);pass.end();
        encoder.copyBufferToBuffer(next,0,read,0,96);
      });
      // Encode an update but never submit it. Retrying must still reset phase 0.
      const abandoned=device.createCommandEncoder();encode(abandoned,key);owner.discard(abandoned);
      for(let step=0;step<14;step++) {
        if(step===13)key[0]=2;
        device.pushErrorScope('validation');
        const encoder=device.createCommandEncoder(),token=encode(encoder,key);
        device.queue.submit([encoder.finish()]);
        const validation=device.popErrorScope().then(error=>{if(error)throw error;});
        await owner.afterSubmit(encoder,validation);
        await read.mapAsync(1);let raw;
        try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
        const n=step===13?1:Math.min(step+1,12),mask=(1<<n)-1;
        for(let pixel=0;pixel<6;pixel++) {
          assert.equal(raw.readFloatLE(pixel*16),n*(n+1)/2);
          assert.equal(raw.readFloatLE(pixel*16+4),n*(pixel+1));
          assert.equal(raw.readFloatLE(pixel*16+8),0);
          assert.equal(raw.readUInt32LE(pixel*16+12),mask);
        }
        records.push({step,...token,hex:raw.toString('hex')});
      }
      assert.deepEqual(errors,[]);
      const report={passed:true,records,errors,scope:'Actual pingpong resource lifecycle only; synthetic estimates, no scene/FPS qualification'};
      await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));
      await writeFile(join(out,'module.wgsl'),code);
      for(const path of ['rhi/solar-cycle-history.mjs','engine/render/solar-cycle-lifecycle.mjs','tools/solar-cycle-history-gpu.mjs'])
        await writeFile(join(out,path.replaceAll('/','__')),await readFile(path));
      return {passed:true,records:records.length};
    } finally {clearTimeout(watchdog);await owner.dispose();read.destroy();device.destroy();}
  });
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv.slice(2)).then(console.log).catch(error=>{console.error(error);process.exitCode=1;});
