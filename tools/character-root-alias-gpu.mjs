import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

async function run(dawn,out){
  await mkdir(out);const save=(name,value)=>writeFile(join(out,name),typeof value==='string'?value:JSON.stringify(value,null,2),{flag:'wx'});
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  const report={passed:false,scope:'D3D12 read-only storage/uniform alias and GPU write->read legality only, not BVH/shadow/frame/performance acceptance',cases:[],errors:[]};
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice();report.alignment=device.limits.minUniformBufferOffsetAlignment;
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    let closing=false;const lost=device.lost.then(info=>{if(!closing)report.errors.push(info.message);});
    device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
    const resources=[],own=r=>(resources.push(r),r);
    device.pushErrorScope('validation');let scope=true;
    try{
      for(const offset of [0,131264*4]){
        assert.equal(offset%report.alignment,0,'Actual device uniform offset alignment');
        const buffer=own(device.createBuffer({size:offset+32,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_SRC}));
        const input=own(device.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
        const output=own(device.createBuffer({size:64,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC}));
        const read=own(device.createBuffer({size:64,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
        const root=`struct Root { lo: vec4u, hi: vec4u, }\n`;
        const write=root+`@group(0) @binding(0) var<storage, read_write> words: array<u32>;
@group(0) @binding(1) var<uniform> input: Root;
@compute @workgroup_size(1) fn main() {
  for(var i=0u;i<4u;i++){words[${offset/4}u+i]=input.lo[i];words[${offset/4+4}u+i]=input.hi[i];}
}`;
        const code=root+`@group(0) @binding(0) var<storage, read> words: array<u32>;
@group(0) @binding(1) var<storage, read_write> result: array<vec4u>;
@group(3) @binding(0) var<uniform> bounds: Root;
@compute @workgroup_size(1) fn main() {
  result[0]=vec4u(words[${offset/4}u],words[${offset/4+1}u],words[${offset/4+2}u],words[${offset/4+3}u]);
  result[1]=vec4u(words[${offset/4+4}u],words[${offset/4+5}u],words[${offset/4+6}u],words[${offset/4+7}u]);
  result[2]=bounds.lo;result[3]=bounds.hi;
}`;
        await save(offset+'-write.wgsl',write);await save(offset+'-read.wgsl',code);
        const visibility=GPUShaderStage.COMPUTE;
        const w=device.createBindGroupLayout({entries:[{binding:0,visibility,buffer:{type:'storage'}},{binding:1,visibility,buffer:{type:'uniform',minBindingSize:32}}]});
        const s=device.createBindGroupLayout({entries:[{binding:0,visibility,buffer:{type:'read-only-storage'}},{binding:1,visibility,buffer:{type:'storage'}}]});
        const empty=device.createBindGroupLayout({entries:[]});
        const u=device.createBindGroupLayout({entries:[{binding:0,visibility,buffer:{type:'uniform',minBindingSize:32}}]});
        const compile=async(source,layouts)=>{
          const module=device.createShaderModule({code:source});const messages=(await module.getCompilationInfo()).messages;
          assert.ok(!messages.some(m=>m.type==='error'));
          return device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:'main'}});
        };
        const wp=await compile(write,[w]),rp=await compile(code,[s,empty,empty,u]);
        const wg=device.createBindGroup({layout:w,entries:[{binding:0,resource:{buffer}},{binding:1,resource:{buffer:input}}]});
        const sg=device.createBindGroup({layout:s,entries:[{binding:0,resource:{buffer}},{binding:1,resource:{buffer:output}}]});
        const ug=device.createBindGroup({layout:u,entries:[{binding:0,resource:{buffer,offset,size:32}}]});
        const eg=device.createBindGroup({layout:empty,entries:[]});
        for(let generation=0;generation<2;generation++){
          const expected=new Uint32Array(generation?[0x3f800000,0x40000000,0x40400000,9,0x40800000,0x40a00000,0x40c00000,0xffffffff]
            :[0x80000000,0x3e800000,0xc1480000,7,0x40480000,0xc0f00000,0x41700000,0xffffffff]);
          device.queue.writeBuffer(input,0,expected);
          const encoder=device.createCommandEncoder();
          const producer=encoder.beginComputePass();producer.setPipeline(wp);producer.setBindGroup(0,wg);producer.dispatchWorkgroups(1);producer.end();
          const consumer=encoder.beginComputePass();consumer.setPipeline(rp);consumer.setBindGroup(0,sg);consumer.setBindGroup(1,eg);consumer.setBindGroup(2,eg);consumer.setBindGroup(3,ug);consumer.dispatchWorkgroups(1);consumer.end();
          encoder.copyBufferToBuffer(output,0,read,0,64);device.queue.submit([encoder.finish()]);
          await read.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();
          const actual=new Uint32Array(bytes.buffer,bytes.byteOffset,16);
          assert.deepEqual([...actual],[...expected,...expected]);
          report.cases.push({offset,generation,sameBufferObject:true,expected:[...expected],actual:[...actual]});
        }
      }
      assert.equal(await device.popErrorScope(),null);scope=false;assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{
      if(scope)report.validationError=(await device.popErrorScope())?.message??null;
      for(const r of resources.reverse())r.destroy();report.resourcesDestroyed=resources.length;
      closing=true;device.destroy();await lost;await save('report.json',report);
    }
  });
}
const [dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
if(child==='child')await run(resolve(dawn),resolve(out));
else{
  await mkdir(resolve(out));const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),'child'],
    {deadlineMs:30000,onOutput:(name,data)=>logs[name].push(data)});
  for(const [name,chunks]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(chunks));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
