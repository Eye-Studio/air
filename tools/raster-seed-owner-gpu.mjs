import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {buildSeededPrimaryFixture} from './helpers/seeded-primary-fixture.mjs';
import {createRasterSeedPrimaryPass} from '../rhi/raster-seed-primary-pass.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

async function run(dawn,out){
  await mkdir(out);const f=await buildSeededPrimaryFixture(),window={};
  vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const selector=window.EngineWgslModuleSelector,source=selector.selectStageModuleSource(f.canonicalSource,'traceMain');
  const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  await save('canonical.wgsl',source);
  const u=new Float32Array(124);u.set([4,2,0,0]);u[7]=70;u[57]=-6371000;u[89]=6371000;
  u.set([0,0,1],72);u.set([1,0,0],76);u.set([0,1,0],80);await save('uniforms.bin',u);
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);const errors=[];let report;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[];let owner,closing=false;
    const lost=device.lost.then(info=>{if(!closing)errors.push(info.message);});
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));const own=r=>(owned.push(r),r);
    const upload=(data,usage)=>{const b=own(device.createBuffer({size:data.byteLength,usage:usage|8}));device.queue.writeBuffer(b,0,data);return b;};
    device.pushErrorScope('validation');
    try{
      const declarations=[...source.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?\s+(\w+)\s*:\s*([^;]+);/g)];
      const sceneEntries=[],sceneResources=[];
      for(const d of declarations.filter(d=>d[1]==='0')){
        const binding=Number(d[2]);let resource,entry={binding,visibility:4};
        if(d[3]){entry.buffer={type:d[3]==='uniform'?'uniform':'read-only-storage'};
          resource={buffer:upload(d[3]==='uniform'?u:new Uint8Array(1024*1024),d[3]==='uniform'?64:128)};
        }else if(d[5]==='sampler'){entry.sampler={type:'filtering'};resource=device.createSampler();}
        else{entry.texture={sampleType:'float'};const t=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:6}));
          device.queue.writeTexture({texture:t},new Uint8Array([255,255,255,255]),{bytesPerRow:4},[1,1]);resource=t.createView();}
        sceneEntries.push(entry);sceneResources.push({binding,resource});
      }
      const formats=['rgba32float','rgba16float','rgba16float','rgba16float'];
      const sceneLayout=device.createBindGroupLayout({entries:sceneEntries});
      const primaryLayout=device.createBindGroupLayout({entries:formats.map((format,binding)=>({binding,visibility:4,storageTexture:{access:'write-only',format}}))});
      const sceneGroup=device.createBindGroup({layout:sceneLayout,entries:sceneResources});
      const textures=formats.map(format=>own(device.createTexture({size:[4,2],format,usage:9})));
      const primaryGroup=device.createBindGroup({layout:primaryLayout,entries:textures.map((t,binding)=>({binding,resource:t.createView()}))});
      const canonical=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[sceneLayout,primaryLayout]}),
        compute:{module:device.createShaderModule({code:source}),entryPoint:'traceMain'}});
      owner=await createRasterSeedPrimaryPass({device,source:f.canonicalSource,selector,sceneBindGroupLayout:sceneLayout,primaryBindGroupLayout:primaryLayout,targetWidth:4,targetHeight:2});
      const rb=own(device.createBuffer({size:2048,usage:9}));
      async function draw(name,seeded){
        const encoder=device.createCommandEncoder();
        if(seeded===null){const pass=encoder.beginComputePass();pass.setPipeline(canonical);pass.setBindGroup(0,sceneGroup);pass.setBindGroup(1,primaryGroup);pass.dispatchWorkgroups(1,1);pass.end();}
        else{owner.beginFrame();assert.equal(owner.encode({encoder,sceneBindGroup:sceneGroup,primaryBindGroup:primaryGroup,
          uniforms:u,targetWidth:4,targetHeight:2,viewport:{x:0,y:0,width:4,height:2},sourceGeneration:1,targetGeneration:1,viewSlot:0,
          encodeSeed(input){if(!seeded)return;
            const values=[[.2,.3,.4,0],[0,1,0,10],[.82,0,129,-1]];
            const pass=encoder.beginRenderPass({colorAttachments:['albedo','hit','material'].map((n,i)=>({view:input[n],loadOp:'clear',storeOp:'store',clearValue:values[i]}))});pass.end();
          }}),true);}
        textures.forEach((texture,i)=>encoder.copyTextureToBuffer({texture},{buffer:rb,offset:i*512,bytesPerRow:256},[4,2]));
        device.queue.submit([encoder.finish()]);if(seeded!==null)owner.afterSubmit(encoder);
        await rb.mapAsync(1);let bytes;try{bytes=Buffer.from(rb.getMappedRange().slice(0));}finally{rb.unmap();}
        await save(name+'.bin',bytes);return bytes;
      }
      const baseline=await draw('canonical',null),fallback=await draw('fallback',false),covered=await draw('covered',true);
      assert.ok(baseline.equals(fallback),'Empty seeds must preserve all four canonical G-buffers exactly');
      for(let y=0;y<2;y++)for(let x=0;x<4;x++){
        const at=y*256+x*16;assert.equal(covered.readFloatLE(at),0);assert.equal(covered.readFloatLE(at+4),1);
        assert.equal(covered.readFloatLE(at+8),0);assert.equal(covered.readFloatLE(at+12),10);
      }
      report={canonicalFallbackExact:true,coveredPixels:8,errors,ordinaryAccepted:false,adapter:adapter.info.description};
    }finally{
      if(owner)await owner.dispose();const error=await device.popErrorScope();if(error)errors.push(error.message);
      await device.queue.onSubmittedWorkDone().catch(e=>errors.push(String(e)));for(const r of owned.reverse())r.destroy();closing=true;device.destroy();await lost;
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
