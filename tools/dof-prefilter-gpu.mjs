import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { isAbsolute, join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { packDofPrefilterFrame } from '../engine/render/dof-prefilter-frame.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

export function dofPrefilterFixtureFrame() {
  return packDofPrefilterFrame({ sourceSize:[2,2],targetSize:[2,2],inputRect:[0,0,2,2],outputRect:[0,0,1,1],
    apertureDiameter:1,focusDistance:0.5,fovScale:1,renderHeight:2 });
}

export function decodeHalf(h) {
  const sign=h&32768?-1:1,exponent=h>>10&31,mantissa=h&1023;
  return exponent===31 ? mantissa?NaN:sign*Infinity : exponent===0
    ? sign*2**-14*mantissa/1024 : sign*2**(exponent-15)*(1+mantissa/1024);
}

async function main([modulePath,output]) {
  assert.ok(isAbsolute(modulePath)&&isAbsolute(output));
  const {ray}=await loadRayTransport('glass'),source=ray.createRayDofPrefilterWGSL(),packet=dofPrefilterFixtureFrame();
  await writeFile(join(output,'prefilter.wgsl'),source);await writeFile(join(output,'frame.bin'),packet);
  const api=await import(pathToFileURL(modulePath).href);Object.assign(globalThis,api.globals);
  const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});
    assert.equal(adapter?.info.isFallbackAdapter,false);
    const device=await adapter.requestDevice(),owned=[],errors=[];let closing=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(`Device lost: ${info.message}`);});
    device.pushErrorScope('validation');
    try {
      const module=device.createShaderModule({code:source}),messages=(await module.getCompilationInfo()).messages;
      assert.ok(!messages.some(m=>m.type==='error'),JSON.stringify(messages));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'dofPrefilterMain'}});
      const uniform=device.createBuffer({size:48,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});owned.push(uniform);
      device.queue.writeBuffer(uniform,0,packet);
      const make=(format,usage)=>{const t=device.createTexture({size:[2,2],format,usage});owned.push(t);return t;};
      const depth=make('rgba32float',GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_DST);
      const color=make('rgba16float',GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST);
      const distances=new Float32Array(16);[.1,.1,3,3].forEach((v,i)=>distances[i*4+3]=v);
      device.queue.writeTexture({texture:depth},distances,{bytesPerRow:32},[2,2]);
      const colors=new Uint16Array(16);for(let i=0;i<4;i++)colors.set([0x4800,0x4400,0x4000,0x3c00],i*4);
      device.queue.writeTexture({texture:color},colors,{bytesPerRow:16},[2,2]);
      const targets=Array.from({length:3},()=>make('rgba16float',GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST));
      const poison=new Uint16Array(16).fill(0x7e00);
      targets.forEach(texture=>device.queue.writeTexture({texture},poison,{bytesPerRow:16},[2,2]));
      const reads=targets.map(()=>{const b=device.createBuffer({size:512,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});owned.push(b);return b;});
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:uniform}},
        {binding:1,resource:depth.createView()},{binding:2,resource:color.createView()},...targets.map((t,i)=>({binding:i+3,resource:t.createView()}))]});
      const planes=[];
      for(const omit of [true,false]) {
        const encoder=device.createCommandEncoder();
        if(!omit){const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(1);pass.end();}
        targets.forEach((texture,i)=>encoder.copyTextureToBuffer({texture},{buffer:reads[i],bytesPerRow:256},[2,2]));
        device.queue.submit([encoder.finish()]);
        for(let i=0;i<3;i++) {
          await reads[i].mapAsync(GPUMapMode.READ);const bytes=Buffer.from(reads[i].getMappedRange().slice(0));reads[i].unmap();
          const words=new Uint16Array(bytes.buffer,bytes.byteOffset,256);
          for(const offset of omit?[0,4,128,132]:[4,128,132])for(let c=0;c<4;c++)assert.equal(words[offset+c],0x7e00);
          if(!omit){await writeFile(join(output,['near','far','radii'][i]+'.bin'),bytes);planes.push(Array.from(words.slice(0,4),decodeHalf));}
        }
      }
      assert.deepEqual(planes[0],[4,2,1,.5]);assert.deepEqual(planes[1],[4,2,1,.5]);
      assert.ok(Math.abs(planes[2][0]-8*Math.sqrt(1.125))<.004);
      assert.ok(Math.abs(planes[2][1]-(2-1/3)*Math.sqrt(1.125))<.001);assert.deepEqual(planes[2].slice(2),[0,0]);
      assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
      return {passed:true,scope:'Standalone prefilter dispatch; not integrated DOF image or FPS',
        sourceSha256:createHash('sha256').update(source).digest('hex'),adapter:adapter.info.description,planes,errors,omissionPoison:true,paddingPoison:true};
    }finally{owned.forEach(resource=>resource.destroy());closing=true;device.destroy();}
  });
  await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error=>{console.error(error);process.exitCode=1;});
