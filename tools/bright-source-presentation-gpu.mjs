import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {PNG} from 'pngjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

async function run(dawn,destination,mode){
  assert.ok(mode===undefined||mode==='post','Unknown bright-source probe mode');
  const withPost=mode==='post';
  const out=resolve(destination);await mkdir(out);const pins={};
  const save=async(name,input)=>{
    const bytes=typeof input==='string'?Buffer.from(input):ArrayBuffer.isView(input)
      ?Buffer.from(input.buffer,input.byteOffset,input.byteLength):Buffer.from(JSON.stringify(input,null,2));
    await writeFile(join(out,name),bytes,{flag:'wx'});pins[name]={bytes:bytes.length,sha256:sha(bytes)};
  };
  const factory=await readFile(new URL('../shaders/webgpu/blit.js',import.meta.url),'utf8'),context={window:{}};
  vm.runInNewContext(factory,context);await save('blit-factory.js',factory);
  if(withPost){const post=await readFile(new URL('../shaders/webgpu/post.js',import.meta.url),'utf8');
    vm.runInNewContext(post,context);await save('post-factory.js',post);}
  const make=context.window.EngineShaderChunks.webgpuBlit.createBlitWGSL;
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const errors=[],results=[];const W=32,H=32,S=128;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],own=x=>(owned.push(x),x);let closing=false;
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    device.addEventListener('uncapturederror',event=>errors.push(event.error.message));
    try{
      device.pushErrorScope('validation');
      const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:2,sampler:{type:'filtering'}},
        {binding:1,visibility:2,texture:{sampleType:'float'}},{binding:2,visibility:2,buffer:{type:'uniform'}}]});
      const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'}),pipelines={};
      for(const upscale of [false,true]){
        const source=make({upscale});await save((upscale?'upscale':'linear')+'.wgsl',source);
        const module=device.createShaderModule({code:source});
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        pipelines[String(upscale)]=await device.createRenderPipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
          vertex:{module,entryPoint:'vsMain'},fragment:{module,entryPoint:'fsMain',targets:[{format:'rgba8unorm'}],
            constants:{APPLY_DISPLAY_TRANSFER:1,TARGET_IS_SRGB:0,FLIP_UV_Y:0}},primitive:{topology:'triangle-list'}});
      }
      const source=own(device.createTexture({size:[W,H],format:'rgba16float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
      const target=own(device.createTexture({size:[S,S],format:'rgba8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC}));
      const uniform=own(device.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
      const read=own(device.createBuffer({size:S*S*4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
      let displayed=source,postPipeline,postGroup,postRead;
      if(withPost){
        displayed=own(device.createTexture({size:[W,H],format:'rgba16float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC}));
        const zero=own(device.createTexture({size:[W,H],format:'rgba16float',usage:GPUTextureUsage.TEXTURE_BINDING}));
        const postFrame=own(device.createBuffer({size:208,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
        const values=new Float32Array(52);values[0]=W;values[1]=H;values[2]=1;values[3]=.35;
        values[8]=1;values[9]=1;values[14]=120;values[15]=-1;values[22]=1;values[24]=1;values[29]=1;
        values[38]=1;values[40]=1;values[45]=1;values[50]=W;values[51]=H;
        device.queue.writeBuffer(postFrame,0,values);await save('post-frame.bin',values);
        const postCode=context.window.EngineShaderChunks.webgpuPost.createPostWGSL('rgba16float');await save('post.wgsl',postCode);
        const module=device.createShaderModule({code:postCode});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        const postLayout=device.createBindGroupLayout({entries:Array.from({length:8},(_,binding)=>({binding,visibility:4,
          ...(binding===1?{storageTexture:{access:'write-only',format:'rgba16float'}}:binding===2?{buffer:{type:'uniform'}}:{texture:{sampleType:'float'}})}))});
        postPipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[postLayout]}),compute:{module,entryPoint:'postMain'}});
        postGroup=device.createBindGroup({layout:postLayout,entries:Array.from({length:8},(_,binding)=>({binding,
          resource:binding===1?displayed.createView():binding===2?{buffer:postFrame}:binding>=5?zero.createView():source.createView()}))});
        postRead=own(device.createBuffer({size:W*H*8,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
      }
      const group=device.createBindGroup({layout,entries:[{binding:0,resource:sampler},{binding:1,resource:displayed.createView()},
        {binding:2,resource:{buffer:uniform}}]});
      const floor=Math.round(255*(2/3)**.4545);
      for(const kind of ['finite-disk','finite-line','maximum-finite-disk',withPost?'finite-flat':'invalid-infinity-ring']){
        const input=new Uint16Array(W*H*4);
        for(let y=0;y<H;y++)for(let x=0;x<W;x++){
          const radius=Math.hypot(x+.5-W/2,y+.5-H/2),inside=kind==='finite-flat'?false:kind==='finite-line'?Math.abs(y+.5-H/2)<1.2:radius<5;
          const value=kind==='invalid-infinity-ring'&&radius>=5&&radius<6?0x7c00:
            inside?(kind==='maximum-finite-disk'?0x7bff:0x5ec0):0x4000;
          input.set([value,value,value,0x3c00],(y*W+x)*4);
        }
        await save(kind+'-input.bin',input);device.queue.writeTexture({texture:source},input,{bytesPerRow:W*8},[W,H]);
        if(withPost){const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(postPipeline);pass.setBindGroup(0,postGroup);
          pass.dispatchWorkgroups(W/8,H/8);pass.end();encoder.copyTextureToBuffer({texture:displayed},{buffer:postRead,bytesPerRow:W*8},[W,H]);
          device.queue.submit([encoder.finish()]);await postRead.mapAsync(GPUMapMode.READ);
          await save(kind+'-post.bin',Buffer.from(postRead.getMappedRange().slice(0)));postRead.unmap();}
        for(const upscale of [false,true])for(const aa of [false,true]){
          const name=kind+'-'+(upscale?'cubic':'linear')+'-'+(aa?'aa':'no-aa');
          device.queue.writeBuffer(uniform,0,new Float32Array([0,1,0,aa?1:0,.5,.5,.5,.5]));
          const encoder=device.createCommandEncoder(),pass=encoder.beginRenderPass({colorAttachments:[{
            view:target.createView(),loadOp:'clear',storeOp:'store',clearValue:[1,0,1,1]}]});
          pass.setPipeline(pipelines[String(upscale)]);pass.setBindGroup(0,group);pass.draw(6);pass.end();
          encoder.copyTextureToBuffer({texture:target},{buffer:read,bytesPerRow:S*4},[S,S]);device.queue.submit([encoder.finish()]);
          await read.mapAsync(GPUMapMode.READ);const pixels=Buffer.from(read.getMappedRange().slice(0));read.unmap();
          let belowBackground=0,min=255,max=0;
          for(let i=0;i<pixels.length;i+=4){assert.equal(pixels[i+3],255);min=Math.min(min,pixels[i]);max=Math.max(max,pixels[i]);
            if(pixels[i]<floor-2)belowBackground++;}
          if(!withPost&&!kind.startsWith('invalid'))assert.equal(belowBackground,0,name);
          const png=new PNG({width:S,height:S});png.data.set(pixels);await save(name+'.png',PNG.sync.write(png));
          await save(name+'-rgba.bin',pixels);results.push({name,kind,upscale,aa,min,max,belowBackground});
        }
      }
      assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
    }finally{await device.queue.onSubmittedWorkDone();owned.reverse().forEach(x=>x.destroy());closing=true;device.destroy();await lost;}
  });
  await save('report.json',{passed:true,size:[S,S],inputSize:[W,H],results,errors,pins,
    scope:withPost?'Actual postMain sharpening35% with DOF/MB/history off, then shared blit/AA/upscale on finite neutral HDR source edges; NOT user scene, browser or FPS acceptance':
      'Actual shared blit/AA/upscale on controlled neutral HDR source edges; invalid infinity is a negative control, NOT proof of nonfinite user scene input. No DOF, scene transport, browser or FPS acceptance'});
  console.log(JSON.stringify(results));
}
const [dawn,destination,childOrMode,childMode]=process.argv.slice(2);
if(childOrMode==='child')await run(dawn,destination,childMode);
else{
  assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child',...(childOrMode?[childOrMode]:[])],
    {deadlineMs:90000,onOutput(stream,data){logs[stream].push(data);}});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
