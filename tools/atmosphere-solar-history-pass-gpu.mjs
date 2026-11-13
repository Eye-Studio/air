import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildSolarHistoryFixture} from './helpers/atmosphere-solar-history-fixture.mjs';
import {createAtmosphereSolarHistoryPass} from '../rhi/atmosphere-solar-history-pass.mjs';
import {withAtmosphereSolarHistory} from '../shaders/webgpu/atmosphere-solar-history.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export async function run([dawn,out]) {
  await mkdir(out);const fixture=await buildSolarHistoryFixture();
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  return withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),resources=[],errors=[],records=[];
    const own=r=>(resources.push(r),r);let owner,other,closing=false;
    device.lost.then(info=>{if(!closing)errors.push(info.message);});
    device.addEventListener('uncapturederror',event=>errors.push(event.error.message));
    const watchdog=setTimeout(()=>device.destroy(),30000);
    try {
      device.pushErrorScope('validation');
      const sceneLayout=device.createBindGroupLayout({entries:[{binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:80}}]});
      const atmosphereLayout=device.createBindGroupLayout({entries:[
        {binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},
        {binding:1,visibility:4,storageTexture:{access:'read-only',format:'rgba16float'}},
        {binding:2,visibility:4,storageTexture:{access:'write-only',format:'rgba16float'}},
      ]});
      owner=await createAtmosphereSolarHistoryPass(device,{...fixture,sceneLayout,atmosphereLayout,width:2,height:3});
      other=await createAtmosphereSolarHistoryPass(device,{...fixture,sceneLayout,atmosphereLayout,width:3,height:2});
      const canonical=fixture.selector.selectStageModuleSource(fixture.source,'atmosphereMain');
      const module=device.createShaderModule({code:canonical});
      const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[sceneLayout,atmosphereLayout]}),compute:{module,entryPoint:'atmosphereMain'}});
      const physical=own(device.createBuffer({size:80,usage:64|8}));
      const sceneBindGroup=device.createBindGroup({layout:sceneLayout,entries:[{binding:1,resource:{buffer:physical}}]});
      const texture=usage=>own(device.createTexture({size:[2,3],format:'rgba16float',usage}));
      const hit=texture(4),staged=texture(8|2),output=texture(8|1),reference=texture(8|1);
      const pixels=new Uint16Array(24);for(let i=0;i<6;i++)pixels.set([0x3400,0x3800,0x3a00,0x3c00],i*4);
      device.queue.writeTexture({texture:staged},pixels,{bytesPerRow:16,rowsPerImage:3},[2,3]);
      const group=target=>device.createBindGroup({layout:atmosphereLayout,entries:[
        {binding:0,resource:hit.createView()},{binding:1,resource:staged.createView()},{binding:2,resource:target.createView()},
      ]});
      const atmosphereBindGroup=group(output),referenceGroup=group(reference);
      const read=own(device.createBuffer({size:1536,usage:1|8}));
      assert.equal(await device.popErrorScope(),null);
      const input=fixture.inputs.slice(),key=new Uint8Array([1]);
      for(let step=0;step<14;step++) {
        if(step===13){input[19]=0;key[0]=2;}
        const active=owner;
        device.queue.writeBuffer(physical,0,input);device.pushErrorScope('validation');
        const encoder=device.createCommandEncoder();
        const token=active.encode(encoder,{sceneBindGroup,atmosphereBindGroup,fingerprint:key,targetWidth:2,targetHeight:3});
        const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,referenceGroup);pass.dispatchWorkgroups(1,1);pass.end();
        encoder.copyTextureToBuffer({texture:output},{buffer:read,offset:0,bytesPerRow:256,rowsPerImage:3},[2,3]);
        encoder.copyTextureToBuffer({texture:reference},{buffer:read,offset:768,bytesPerRow:256,rowsPerImage:3},[2,3]);
        device.queue.submit([encoder.finish()]);
        await active.afterSubmit(encoder,device.popErrorScope().then(error=>{if(error)throw error;}));
        await read.mapAsync(1);let raw;
        try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
        let maxHalfSteps=0;
        for(let y=0;y<3;y++)for(let x=0;x<2;x++)for(let c=0;c<4;c++){
          const offset=y*256+x*8+c*2,a=raw.readUInt16LE(offset),b=raw.readUInt16LE(768+offset);
          assert.ok(a<0x7c00&&b<0x7c00,'finite nonnegative half output');
          maxHalfSteps=Math.max(maxHalfSteps,Math.abs(a-b));
        }
        assert.ok(maxHalfSteps<=1,'canonical warmup, completed reuse and reset match reference within one half step');
        records.push({step,...token,maxHalfSteps});await writeFile(join(out,step+'.bin'),raw);
      }
      assert.throws(()=>other.encode(device.createCommandEncoder(),{sceneBindGroup,atmosphereBindGroup,
        fingerprint:key,targetWidth:2,targetHeight:3}),/full-target mono/);
      assert.deepEqual(errors,[]);
      await writeFile(join(out,'report.json'),JSON.stringify({passed:true,records,errors,halfStepGate:1,
        warmup:'canonical',scope:'Actual atmosphere entry/compositor and owned transport pass; synthetic G-buffer/world. Not full-RHI or FPS acceptance'},null,2));
      await writeFile(join(out,'canonical.wgsl'),canonical);
      await writeFile(join(out,'candidate.wgsl'),fixture.selector.selectStageModuleSource(withAtmosphereSolarHistory(fixture.source,fixture.selector,{packed:true}),'atmosphereMain'));
      await writeFile(join(out,'input.bin'),Buffer.from(fixture.inputs.buffer));
      for(const path of ['shaders/webgpu/atmosphere-solar-history.mjs','rhi/atmosphere-solar-history-pass.mjs','tools/atmosphere-solar-history-pass-gpu.mjs','tools/helpers/atmosphere-solar-history-fixture.mjs'])
        await writeFile(join(out,path.replaceAll('/','__')),await readFile(path));
      return {passed:true,records:records.length};
    } finally {clearTimeout(watchdog);await owner?.dispose();await other?.dispose();await device.queue.onSubmittedWorkDone();resources.reverse().forEach(r=>r.destroy());closing=true;device.destroy();}
  });
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv.slice(2)).then(console.log).catch(error=>{console.error(error);process.exitCode=1;});
