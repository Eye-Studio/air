import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
async function run(dawn,out,canonicalRoot,candidateRoot){
  await mkdir(out);
  const save=(name,data)=>writeFile(join(out,name),typeof data==='string'||ArrayBuffer.isView(data)?data:JSON.stringify(data,null,2),{flag:'wx'});
  const report={scope:'Actual shared velocity tile kernels only; not complete frame or browser startup',compile:[],cases:[],errors:[],passed:false};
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
      const focus=tex(width,height,'rgba32float'),unused=tex(width,height,'rgba32float');
      const input=new Float32Array(width*height*4);
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const i=(y*width+x)*4;
        input[i+1]=Math.log2(1+((x*13+y*29)%113===0?1e6:1+(x*17+y*7)%1000));
        input[i+2]=((x*7+y*11)%61-30)*.5;input[i+3]=((x*19+y*3)%47-23)*.5;
      }
      await save('input.f32.bin',input);
      device.queue.writeTexture({texture:focus},input,{bytesPerRow:width*16},[width,height]);
      const uniform=own(device.createBuffer({size:208,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
      const layout=device.createBindGroupLayout({entries:[
        {binding:0,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:'unfilterable-float'}},
        {binding:1,visibility:GPUShaderStage.COMPUTE,storageTexture:{access:'write-only',format:'rgba16float'}},
        {binding:2,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform'}},
        {binding:3,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:'unfilterable-float'}},
        {binding:4,visibility:GPUShaderStage.COMPUTE,storageTexture:{access:'write-only',format:'rgba16float'}},
      ]});
      const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]}),roles={};
      for(const [role,root]of [['canonical',canonicalRoot],['candidate',candidateRoot]]){
        const source=await readFile(join(root,'shaders/webgpu/post.js'),'utf8'),window={};
        vm.runInNewContext(source,{window});
        const code=window.EngineShaderChunks.webgpuPost.createTileVelocityWGSL();
        await save(role+'.wgsl',code);await save(role+'-factory.js',source);
        const start=performance.now(),module=device.createShaderModule({code,label:role});
        const diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
        await save(role+'-diagnostics.json',diagnostics);assert.ok(diagnostics.every(m=>m.type!=='error'));
        const record={role,sourceSha256:sha(source),wgslSha256:sha(code),moduleMs:performance.now()-start,pipelines:[]};
        const pipelines=[];
        for(const entryPoint of ['tileMaxMain','tileNeighborMaxMain']){
          const before=performance.now();
          pipelines.push(await device.createComputePipelineAsync({label:role+'-'+entryPoint,layout:pipelineLayout,compute:{module,entryPoint}}));
          record.pipelines.push({entryPoint,ms:performance.now()-before});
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
            else assert.ok(bytes.equals(snapshots[key]),'Exact output '+key);
          }
        }
        report.cases.push({rect,outputs:4,exact:true});
      }
      assert.ok(snapshots['0-2'].some(b=>b!==0),'Nonzero neighbor velocity witness');
      const validation=await device.popErrorScope();assert.equal(validation,null);assert.deepEqual(report.errors,[]);
      report.passed=true;
    }finally{
      for(const resource of owned.reverse())resource.destroy();
      report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;await save('report.json',report);
    }
  });
}
const [dawn,out,canonical,candidate,child]=process.argv.slice(2);
assert.ok(dawn&&out&&canonical&&candidate);
if(child==='child')await run(dawn,out,canonical,candidate);
else{
  const root=resolve(out);await mkdir(root);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(root,'probe'),resolve(canonical),resolve(candidate),'child'],
    {deadlineMs:360000,onOutput(name,b){logs[name].push(b);}});
  for(const[name,parts]of Object.entries(logs))await writeFile(join(root,name+'.log'),Buffer.concat(parts));
  await writeFile(join(root,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));
  if(!owner.passed)process.exitCode=1;
}
