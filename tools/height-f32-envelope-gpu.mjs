import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {boundHeightF32Envelope} from '../engine/world/height-f32-envelope.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
async function run(dawn,fieldPath,out){
  await mkdir(out);const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||ArrayBuffer.isView(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  const bytes=await readFile(fieldPath),data=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  const rows=[],add=(name,p,a,c,w=1,m=1,alpha=1)=>rows.push({name,values:[p,a,c,alpha,w,m,0,0].map(Math.fround)});
  add('cancellation',2**-13,8192,-8192);add('cancellation-negative',-(2**-13),-8192,8192);
  add('zero',0,0,0);add('subnormal',2**-149,2**-148,-(2**-149));
  add('opposite',-12000,12000,-12000);add('disabled',-12000,12000,12000,0,0,0);
  const d=data[15],c=data[d+37],width=data[2],height=data[3];assert.equal(data[0],4);
  let seed=0x1986;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
  for(let i=0;i<512;i++){
    const p=data[16+Math.floor(random()*width*height)],a=data[d+40+Math.floor(random()*513*513)],camera=data[c+40+Math.floor(random()*513*513)];
    add('actual-texels-'+i,p,a,camera,random(),random(),random());
  }
  const input=new Float32Array(rows.flatMap(r=>r.values));
  const bounds=rows.map(r=>{const[p,a,c,alpha,w,m]=r.values,box=x=>({min:x,max:x});
    return boundHeightF32Envelope({parent:box(p),actor:box(a),camera:box(c),actorWeight:[alpha,alpha],cameraWeight:[w,w],actorMask:[m,m]});});
  const code=`struct Case { heights:vec4f,weights:vec4f, }
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${rows.length}u){return;}let v=cases[gid.x];let p=v.heights.x;let a=v.heights.y;let c=v.heights.z;
  let alpha=v.heights.w;let w=v.weights.x;let m=v.weights.y;
  var canonical=mix(p,a,alpha);canonical+=(c-p)*w*m;
  let expanded=p*(1.0-alpha)+a*alpha+c*w*m-p*w*m;
  let alternate=p+alpha*(a-p)+(c-p)*(w*m);
  let fused=fma(a,alpha,p*(1.0-alpha))+fma(c,w*m,-p*(w*m));
  outputs[gid.x]=vec4f(canonical,expanded,alternate,fused);
}`;
  await save('cases.json',rows);await save('input.bin',Buffer.from(input.buffer));await save('bounds.json',bounds);await save('shader.wgsl',code);
  await save('bound-source.mjs',(await readFile(new URL('../engine/world/height-f32-envelope.mjs',import.meta.url))).toString());
  await save('reference-source.mjs',(await readFile(new URL('../engine/world/height-envelope.mjs',import.meta.url))).toString());
  await save('driver-source.mjs',(await readFile(fileURLToPath(import.meta.url))).toString());
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  const report={passed:false,records:rows.length,errors:[],fieldSha256:sha(bytes),scope:'Scalar composed-height arithmetic only; no geographic, interpolation, ray or engine FPS acceptance'};
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};const device=await adapter.requestDevice(),resources=[],own=r=>(resources.push(r),r);let closing=false;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
    device.pushErrorScope('validation');let scope=true;
    try{
      const inputBuffer=own(device.createBuffer({size:input.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(inputBuffer,0,input);
      const output=own(device.createBuffer({size:rows.length*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(output,0,new Uint32Array(rows.length*4).fill(0x7fc00000));
      const rb=own(device.createBuffer({size:rows.length*16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
      const module=device.createShaderModule({code}),info=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save('diagnostics.json',info);assert.ok(!info.some(m=>m.type==='error'));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:inputBuffer}},{binding:1,resource:{buffer:output}}]});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(rows.length/64));pass.end();encoder.copyBufferToBuffer(output,0,rb,0,rows.length*16);device.queue.submit([encoder.finish()]);
      await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save('actual.bin',actual);
      let referenceMisses=0;for(let i=0;i<rows.length;i++)for(let k=0;k<4;k++){
        const v=actual.readFloatLE(i*16+k*4),b=bounds[i];assert.ok(Number.isFinite(v)&&b.min<=v&&v<=b.max,'F32 enclosure '+rows[i].name+' variant'+k);
        if(v<b.reference.min||v>b.reference.max)referenceMisses++;
      }
      assert.ok(referenceMisses>0,'Counterexample must discriminate old reference bounds');report.referenceMisses=referenceMisses;
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope){scope=false;report.validationError=(await device.popErrorScope())?.message??null;}for(const r of resources.reverse())r.destroy();report.resourcesDestroyed=resources.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const[dawn,field,out,child]=process.argv.slice(2);assert.ok(dawn&&field&&out);
if(child==='child')await run(resolve(dawn),resolve(field),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(field),join(resolve(out),'probe'),'child'],{deadlineMs:60000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}
