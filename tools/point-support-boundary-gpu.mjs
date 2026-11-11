import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {pointSupportBoundaryFixture,checkPointSupportBoundary} from './point-support-boundary-fixture.mjs';

async function run(dawn,capture,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const source=await readFile(join(capture,'probe/budget-candidate-atmosphere.wgsl'),'utf8');
  const field=await readFile(join(capture,'probe/global-relief.bin')),fixture=pointSupportBoundaryFixture(field);
  const selector=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context={window:{}};
  vm.runInNewContext(selector,context);
  const fn=context.window.EngineWgslModuleSelector.functionRange(source,'pointHeightSample').text;
  const structure=source.match(/struct PointHeightFrame \{[\s\S]*?\n\}/)?.[0];assert.ok(structure);
  const code=`${structure}\n${fn}
struct Case { frame:PointHeightFrame,coordinate:vec4f,offset:vec4u, }
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@group(0) @binding(18) var<storage,read> globalRelief:array<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${fixture.cases.length}u){return;}let c=cases[gid.x];
  outputs[gid.x]=vec4f(c.coordinate.xy,pointHeightSample(c.offset.x,c.frame,c.coordinate.xy));
}`;
  for(const[n,v]of Object.entries({'shader.wgsl':code,'sampler.wgsl':fn,'selector.js':selector,
    'input.bin':fixture.input,'negative.bin':fixture.negative,'contexts.json':fixture.contexts,'cases.json':fixture.cases}))await save(n,v);
  for(const path of ['tools/point-support-boundary-gpu.mjs','tools/point-support-boundary-fixture.mjs',
    'engine/world/point-grid-value-envelope.mjs','engine/world/height-envelope.mjs','engine/world/height-f32-envelope.mjs','engine/world/f32-coordinate-interval.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  const report={passed:false,errors:[],sourceSha256:sha(source),fieldSourceSha256:sha(field),fieldBindingSha256:sha(fixture.field),
    fieldBindingBytes:fixture.field.length,resourcesDestroyed:0,
    scope:'Actual canonical pointHeightSample with explicit grid coordinates on actor/camera data plus negative synthetic grid; not projected coordinates, full field/ray/FPS or runtime acceptance'};
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice(),owned=[],own=r=>(owned.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
    device.pushErrorScope('validation');
    try{
      const upload=bytes=>{const b=own(device.createBuffer({size:bytes.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,bytes);return b;};
      const input=upload(fixture.input),data=upload(fixture.field),size=fixture.cases.length*16;
      const output=own(device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC}));
      const read=own(device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
      const started=performance.now(),module=device.createShaderModule({code});
      const diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save('diagnostics.json',diagnostics);
      assert.ok(!diagnostics.some(m=>m.type==='error'));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});report.prepareMs=performance.now()-started;
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:output}},{binding:18,resource:{buffer:data}}]});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(fixture.cases.length/64));pass.end();
      encoder.copyBufferToBuffer(output,0,read,0,size);device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
      const actual=Buffer.from(read.getMappedRange().slice(0));read.unmap();await save('actual.bin',actual);report.counts=checkPointSupportBoundary(fixture,actual);
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{
      if(scope)report.validationError=(await device.popErrorScope())?.message??null;
      for(const r of owned.reverse()){if(r.mapState&&r.mapState!=='unmapped')r.unmap();r.destroy();}report.resourcesDestroyed=owned.length;
      closing=true;device.destroy();await lost;await save('report.json',report);
    }
  });
}
const[dawn,capture,out,child]=process.argv.slice(2);assert.ok(dawn&&capture&&out);
if(child==='child')await run(resolve(dawn),resolve(capture),resolve(out));
else{
  await mkdir(resolve(out));const logs={stdout:[],stderr:[]};
  const result=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(capture),join(resolve(out),'probe'),'child'],{deadlineMs:60000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
}
