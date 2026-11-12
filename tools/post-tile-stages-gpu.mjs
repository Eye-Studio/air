import assert from 'node:assert/strict';
import {splitPostTileStages} from '../shaders/webgpu/post-tile-stages.mjs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export function requireExactTileOutput(reference, candidate, label) {
  assert.equal(reference.length, 32*20*8, 'Complete unpadded tile output required');
  assert.equal(candidate.length, reference.length);
  assert.ok(candidate.equals(reference), 'Exact output '+label);
}
async function run(dawn,out,sourceRoot){
  await mkdir(out);
  const save=(name,data)=>writeFile(join(out,name),typeof data==='string'||ArrayBuffer.isView(data)?data:JSON.stringify(data,null,2),{flag:'wx'});
  const report={scope:'Original versus OFF split Post tile kernels, exact four outputs; API preparation wall times only, not FPS or cold-cache proof',compile:[],cases:[],errors:[],passed:false};
  const api=await import(pathToFileURL(resolve(dawn)));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});
    assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],own=x=>(owned.push(x),x);
    report.adapter=Object.fromEntries(['vendor','device','description','architecture'].map(k=>[k,adapter.info[k]]));
    device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
    let closing=false;const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});
    device.pushErrorScope('validation');
    try{
      const width=512,height=320,tw=32,th=20;
      const tex=(w,h,format)=>own(device.createTexture({size:[w,h],format,
        usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST}));
      const focus=tex(width,height,'rgba16float'),unused=tex(width,height,'rgba16float');
      const input=new Float32Array(width*height*4);
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const i=(y*width+x)*4;
        input[i+1]=Math.log2(1+((x*13+y*29)%113===0?1e6:1+(x*17+y*7)%1000));
        input[i+2]=((x*7+y*11)%61-30)*.5;input[i+3]=((x*19+y*3)%47-23)*.5;
      }
      await save('input.f32.bin',input);
      const half=new Uint16Array(input.length);
      // Fixture values are finite; explicit binary16 conversion keeps upload format faithful.
      const scratch=new DataView(new ArrayBuffer(4));
      for(let i=0;i<input.length;i++){
        scratch.setFloat32(0,input[i]);const bits=scratch.getUint32(0),sign=(bits>>>16)&32768;
        let e=((bits>>>23)&255)-127+15,m=bits&0x7fffff;
        if(e<=0){m=(m|0x800000)>>>Math.min(31,1-e);e=0;}
        const rounded=m+4095+((m>>>13)&1);half[i]=sign+(e<<10)+(rounded>>>13);
      }
      await save('input.f16.bin',half);
      device.queue.writeTexture({texture:focus},half,{bytesPerRow:width*8},[width,height]);
      const uniform=own(device.createBuffer({size:208,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
      const layout=device.createBindGroupLayout({entries:[
        {binding:0,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:'float'}},
        {binding:1,visibility:GPUShaderStage.COMPUTE,storageTexture:{access:'write-only',format:'rgba16float'}},
        {binding:2,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform'}},
        {binding:3,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:'float'}},
        {binding:4,visibility:GPUShaderStage.COMPUTE,storageTexture:{access:'write-only',format:'rgba16float'}},
      ]});
      const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]}),roles={};
      for(const role of ['canonical','candidate']){
        const root=sourceRoot;
        const source=await readFile(join(root,'shaders/webgpu/post.js'),'utf8'),window={};
        vm.runInNewContext(source,{window});
        const code=window.EngineShaderChunks.webgpuPost.createTileVelocityWGSL();
        await save(role+'.wgsl',code);await save(role+'-factory.js',source);
        const selectorWindow={};
        vm.runInNewContext(await readFile(join(root,'shaders/webgpu/wgsl-module-selector.js'),'utf8'),{window:selectorWindow});
        const split=splitPostTileStages(code,selectorWindow.EngineWgslModuleSelector);
        const start=performance.now(),module=device.createShaderModule({code,label:role});
        const diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
        await save(role+'-diagnostics.json',diagnostics);assert.ok(diagnostics.every(m=>m.type!=='error'));
        const record={role,sourceSha256:sha(source),wgslSha256:sha(code),moduleMs:performance.now()-start,pipelines:[]};
        const pipelines=[];
        for(const entryPoint of ['tileMaxMain','tileNeighborMaxMain']){
          const moduleStart=performance.now();
          let selectedModule=module;
          if(role==='candidate'){
            await save(role+'-'+entryPoint+'.wgsl',split[entryPoint]);
            selectedModule=device.createShaderModule({code:split[entryPoint],label:role+'-'+entryPoint});
            const messages=(await selectedModule.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
            await save(role+'-'+entryPoint+'-diagnostics.json',messages);assert.ok(messages.every(m=>m.type!=='error'));
          }
          const stageModuleMs=performance.now()-moduleStart,before=performance.now();
          pipelines.push(await device.createComputePipelineAsync({label:role+'-'+entryPoint,layout:pipelineLayout,compute:{module:selectedModule,entryPoint}}));
          record.pipelines.push({entryPoint,ms:performance.now()-before,stageModuleMs});
        }
        report.compile.push(record);await save(role+'-compile.json',record);
        const outputs=Array.from({length:4},()=>tex(tw,th,'rgba16float'));
        const group=(a,b,c,d)=>device.createBindGroup({layout,entries:[
          {binding:0,resource:a.createView()},{binding:1,resource:b.createView()},
          {binding:2,resource:{buffer:uniform}},{binding:3,resource:c.createView()},
          {binding:4,resource:d.createView()},
        ]});
        roles[role]={pipelines,outputs,groups:[group(focus,outputs[0],unused,outputs[1]),group(outputs[0],outputs[2],outputs[1],outputs[3])]};
      }
      const rects=[[0,0,512,320],[0,0,255,320],[255,0,512,320],[3,5,509,317],[18,17,19,18],[0,0,0,0]];
      const snapshots={};
      for(const [index,rect]of rects.entries()){
        const params=new Float32Array(52);params.set([width,height]);params.set(rect,48);
        device.queue.writeBuffer(uniform,0,params);
        for(const [role,r]of Object.entries(roles)){
          const encoder=device.createCommandEncoder();
          for(let i=0;i<2;i++){
            const pass=encoder.beginComputePass();pass.setPipeline(r.pipelines[i]);pass.setBindGroup(0,r.groups[i]);
            pass.dispatchWorkgroups(Math.ceil(tw/8),Math.ceil(th/8));pass.end();
          }
          const reads=r.outputs.map(texture=>{
            const buffer=own(device.createBuffer({size:tw*8*th,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
            encoder.copyTextureToBuffer({texture},{buffer,bytesPerRow:tw*8},[tw,th]);return buffer;
          });
          device.queue.submit([encoder.finish()]);
          for(const [target,buffer]of reads.entries()){
            await buffer.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(buffer.getMappedRange().slice(0));buffer.unmap();
            const key=index+'-'+target;await save(role+'-'+key+'.f16.bin',bytes);
            if(role==='canonical')snapshots[key]=bytes;
            else requireExactTileOutput(snapshots[key],bytes,key);
          }
        }
        report.cases.push({rect,outputs:4,exact:true});
      }
      for(let target=0;target<4;target++)assert.ok(snapshots['0-'+target].some(b=>b!==0),'Nonzero output witness '+target);
      assert.ok(!snapshots['1-2'].equals(snapshots['2-2']),'Stereo rectangles discriminate');
      const validation=await device.popErrorScope();assert.equal(validation,null);assert.deepEqual(report.errors,[]);
      report.passed=true;
    }finally{
      for(const resource of owned.reverse())resource.destroy();
      report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;await save('report.json',report);
    }
  });
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
const [dawn,out,sourceRoot=process.cwd(),child]=process.argv.slice(2);
assert.ok(dawn&&out);
if(child==='child')await run(dawn,out,sourceRoot);
else{
  const root=resolve(out);await mkdir(root);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(root,'probe'),resolve(sourceRoot),'child'],
    {deadlineMs:360000,onOutput(name,b){logs[name].push(b);}});
  for(const[name,parts]of Object.entries(logs))await writeFile(join(root,name+'.log'),Buffer.concat(parts));
  await writeFile(join(root,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));
  if(!owner.passed)process.exitCode=1;
}
}
