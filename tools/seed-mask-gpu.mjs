import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildSeedMaskFixture,checkSeedMask} from './helpers/seed-mask-fixture.mjs';
import {rasterSeedLayoutEntries} from '../shaders/webgpu/raster-seed-dispatch.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
async function run(dawn,out){
  await mkdir(out);const f=await buildSeedMaskFixture(),save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  for(const k of ['covered','fallback']){await save(k+'.wgsl',f[k]);await save('real-'+k+'.wgsl',f.realModules[k]);}
  for(const k of ['uniforms','metadata','hit','albedo','material'])await save(k+'.bin',f[k]);
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);let report;const errors=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[];let closing=false;const lost=device.lost.then(info=>{if(!closing)errors.push(info.message);});
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));const own=r=>(owned.push(r),r);
    const upload=(data,usage)=>{const b=own(device.createBuffer({size:data.byteLength,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,data);return b;};
    device.pushErrorScope('validation');
    try{
      const layouts=[device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:496}}]}),
        device.createBindGroupLayout({entries:[{binding:30,visibility:4,buffer:{type:'storage'}}]}),device.createBindGroupLayout({entries:rasterSeedLayoutEntries()})];
      const layout=device.createPipelineLayout({bindGroupLayouts:layouts}),pipelines={};
      for(const name of ['covered','fallback']){
        const module=device.createShaderModule({code:f[name]}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
        await save(name+'-diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
        pipelines[name]=await device.createComputePipelineAsync({layout,compute:{module,entryPoint:name==='covered'?'qaMaskCovered':'qaMaskFallback'}});
      }
      const u=upload(f.uniforms,GPUBufferUsage.UNIFORM),meta=upload(f.metadata,GPUBufferUsage.UNIFORM);
      const texture=(data,width=4)=>{
        const t=own(device.createTexture({size:[width,2],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
        device.queue.writeTexture({texture:t},data,{bytesPerRow:width*16},[width,2]);return t.createView();
      };
      const hit=texture(f.hit),albedo=texture(f.albedo),material=texture(f.material),wrong=texture(f.albedo.slice(0,16),2);
      const initial=new Uint32Array(11*4).fill(0xdeadbeef);for(let i=0;i<8;i++)initial.set([0,0,0],i*4);
      const output=upload(initial,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),rb=own(device.createBuffer({size:initial.byteLength,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
      const g0=device.createBindGroup({layout:layouts[0],entries:[{binding:0,resource:{buffer:u}}]}),g1=device.createBindGroup({layout:layouts[1],entries:[{binding:30,resource:{buffer:output}}]});
      const records=[];
      for(const c of f.cases){
        device.queue.writeBuffer(u,0,c.frame);device.queue.writeBuffer(meta,0,c.meta);device.queue.writeBuffer(output,0,initial);
        await save(c.name+'-frame.bin',c.frame);await save(c.name+'-meta.bin',c.meta);
        const g2=device.createBindGroup({layout:layouts[2],entries:[{binding:0,resource:{buffer:meta}},{binding:1,resource:hit},
          {binding:2,resource:c.wrongTexture?wrong:albedo},{binding:3,resource:material}]});
        const encoder=device.createCommandEncoder();for(const name of c.reverse?['fallback','covered']:['covered','fallback']){
          const pass=encoder.beginComputePass();pass.setPipeline(pipelines[name]);pass.setBindGroup(0,g0);pass.setBindGroup(1,g1);pass.setBindGroup(2,g2);pass.dispatchWorkgroups(1);pass.end();
        }
        encoder.copyBufferToBuffer(output,0,rb,0,rb.size);device.queue.submit([encoder.finish()]);await rb.mapAsync(GPUMapMode.READ);
        let bytes;try{bytes=Buffer.from(rb.getMappedRange().slice(0));}finally{rb.unmap();}await save(c.name+'.bin',bytes);records.push(checkSeedMask(f,c.name,bytes));
      }
      report={records,adapter:adapter.info.description,errors,ordinaryAccepted:false};
    }finally{
      const error=await device.popErrorScope();if(error)errors.push(error.message);await device.queue.onSubmittedWorkDone().catch(e=>errors.push(String(e)));
      for(const r of owned.reverse())r.destroy();closing=true;device.destroy();await lost;
    }
  });await save('report.json',report);assert.deepEqual(errors,[]);
}
const[dawn,destination,child]=process.argv.slice(2);assert.ok(dawn&&destination);
if(child==='child')await run(resolve(dawn),resolve(destination));
else{const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],{deadlineMs:90000,onOutput:(n,b)=>logs[n].push(b)});
  for(const[n,parts]of Object.entries(logs))await writeFile(join(out,n+'.log'),Buffer.concat(parts));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));
  console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
