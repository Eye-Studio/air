import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {composedReliefFixture,composedReliefShader} from './composed-relief-probe.mjs';
import {buildPointZeroAngleSource} from '../shaders/webgpu/point-zero-angle-source.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {boundFinitePointAngle} from '../engine/world/point-finite-angle-envelope.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
async function run(dawn,capture,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const read=n=>readFile(join(capture,'probe',n));
  const uniforms=await read('query-uniforms-sun-0-horizon.bin'),records=await read('query-samples-sun-0-horizon.bin'),field=await read('global-relief.bin');
  const canonical=(await read('budget-candidate-atmosphere.wgsl')).toString(),selector=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const window={};vm.runInNewContext(selector,{window});const range=window.EngineWgslModuleSelector.functionRange;
  const candidate=buildPointZeroAngleSource(canonical,range),fixture=composedReliefFixture(uniforms,records,field);
  const packet=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length));
  // Retain all eight component bounds, including unused parent/camera values.
  const options={opaqueActorElision:false,affineVertical:true,heightPolynomial:true,supportCrossings:true,stablePointAngles:true};
  const model=buildComposedReliefEnvelope(packet,options);
  const contexts=fixture.contexts.map(c=>({...c,bound:model.querySegment(c)}));
  const shaders=[composedReliefShader(canonical,selector,fixture.cases.length),composedReliefShader(candidate,selector,fixture.cases.length)];
  const cases=[];
  for(const x of [.5,1,2,6371000])for(const ratio of [-2,-1.000001,-1,-.5,0,.5,1,1.000001,2]){
    const y=Math.fround(x*2**-12*ratio);cases.push({x:Math.fround(x),y,branch:x>=1&&Math.abs(y)<=Math.fround(x*2**-12)?'linear':'atan'});
  }
  for(const x of [1,6371000])for(const y of [-(2**-127),-0,0,2**-127])cases.push({x,y,branch:'linear'});
  // The x<1/y=0 fallback is deliberately not certified by this model.
  const controls=cases.filter(c=>!(c.x<1&&c.y===0)),input=Buffer.from(new Float32Array(controls.flatMap(c=>[c.y,c.x,0,0])).buffer);
  const code=range(candidate,'pointHeightAngleFinite').text+`
@group(0) @binding(0) var<storage,read> cases:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${controls.length}u){return;}let c=cases[gid.x];
  outputs[gid.x]=vec4f(pointHeightAngleFinite(c.x,c.y),c.x,c.y,1.0);
}`;
  const sourcePaths=['tools/point-zero-angle-gpu.mjs','tools/composed-relief-probe.mjs','shaders/webgpu/point-zero-angle-source.mjs',
    'engine/world/point-finite-angle-envelope.mjs','engine/world/point-ray-coordinate-envelope.mjs','engine/world/composed-relief-envelope.mjs'];
  const sources={};for(const path of sourcePaths){const b=await readFile(new URL('../'+path,import.meta.url));sources[path]={sha256:sha(b),text:b.toString()};}
  for(const[n,v]of Object.entries({'canonical.wgsl':canonical,'candidate.wgsl':candidate,'original-probe.wgsl':shaders[0],'candidate-probe.wgsl':shaders[1],
    'angle.wgsl':code,'angle-cases.json':controls,'angle-input.bin':input,'contexts.json':contexts,'cases.json':fixture.cases,
    'input.bin':fixture.input,'uniforms.bin':uniforms,'sources.json':sources}))await save(n,v);
  const report={passed:false,errors:[],resourcesDestroyed:0,options,inputs:{field:sha(field),uniforms:sha(uniforms),records:sha(records),canonical:sha(canonical)},
    scope:'Actual sampled component/field execution only; not continuous GPU traversal, complete visibility, visual quality, frame time or production acceptance'};
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice(),owned=[],own=r=>(owned.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      const upload=(bytes,usage)=>{const b=own(device.createBuffer({size:bytes.length,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,bytes);return b;};
      const ub=upload(uniforms,GPUBufferUsage.UNIFORM),ib=upload(fixture.input,GPUBufferUsage.STORAGE);
      const fb=own(device.createBuffer({size:20635844,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(fb,0,field);
      async function dispatch(shader,entry,count,groups,prefix){
        const module=device.createShaderModule({code:shader}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
        await save(prefix+'-diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
        const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:entry}}),bytes=count*(entry==='main'?16:32);
        const output=own(device.createBuffer({size:bytes,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(output,0,new Uint32Array(bytes/4).fill(0x7fc00000));
        const rb=own(device.createBuffer({size:bytes,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
        const binds=groups(pipeline,output),e=device.createCommandEncoder(),p=e.beginComputePass();p.setPipeline(pipeline);binds.forEach((b,i)=>p.setBindGroup(i,b));p.dispatchWorkgroups(Math.ceil(count/64));p.end();e.copyBufferToBuffer(output,0,rb,0,bytes);device.queue.submit([e.finish()]);
        await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save(prefix+'.bin',actual);return actual;
      }
      const group=(p,i,entries)=>device.createBindGroup({layout:p.getBindGroupLayout(i),entries:entries.map(([binding,buffer])=>({binding,resource:{buffer}}))});
      const groups=(p,o)=>[group(p,0,[[0,ub],[18,fb]]),group(p,1,[[0,ib],[1,o]])];
      const original=await dispatch(shaders[0],'qaComposedMain',fixture.cases.length,groups,'original');
      const actual=await dispatch(shaders[1],'qaComposedMain',fixture.cases.length,groups,'candidate');
      let bounded=0,unknown=0,changed=0,maxFieldDelta=0,maxComponentDelta=0;
      fixture.cases.forEach((c,i)=>{
        const b=contexts[c.context].bound;
        const bounds=b.status==='bounded'?[b.field,b.parent,b.altitude,b.mask,b.actor.height,b.actor.weight,b.camera.height,b.camera.weight]:null;
        for(let k=0;k<8;k++){
          const v=actual.readFloatLE(i*32+k*4),ref=original.readFloatLE(i*32+k*4);assert.ok(Number.isFinite(v)&&Number.isFinite(ref));
          const delta=Math.abs(v-ref);if(delta){changed++;maxComponentDelta=Math.max(maxComponentDelta,delta);if(k===0)maxFieldDelta=Math.max(maxFieldDelta,delta);}
          if(bounds)assert.ok(bounds[k].min<=v&&v<=bounds[k].max,`case${i}/component${k} outside ${JSON.stringify(bounds[k])}: ${v}`);
        }
        if(bounds)bounded++;else unknown++;
      });
      const ab=upload(input,GPUBufferUsage.STORAGE),angles=await dispatch(code,'main',controls.length,(p,o)=>[group(p,0,[[0,ab],[1,o]])],'angle');
      controls.forEach((c,i)=>{
        const v=angles.readFloatLE(i*16);assert.ok(Number.isFinite(v));assert.equal(angles.readFloatLE(i*16+12),1);
        const b=boundFinitePointAngle({min:c.y,max:c.y},{min:c.x,max:c.x});assert.ok(b.min<=v&&v<=b.max,`angle${i}: ${v}`);
      });
      assert.ok(bounded>0&&unknown>0);report.result={fieldSamples:fixture.cases.length,bounded,unknown,changedComponents:changed,maxFieldDelta,maxComponentDelta,
        angleControls:controls.length,linearControls:controls.filter(c=>c.branch==='linear').length};
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope)report.validationError=(await device.popErrorScope())?.message??null;for(const r of owned.reverse())r.destroy();report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const[dawn,capture,out,child]=process.argv.slice(2);assert.ok(dawn&&capture&&out);
if(child==='child')await run(resolve(dawn),resolve(capture),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(capture),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}
