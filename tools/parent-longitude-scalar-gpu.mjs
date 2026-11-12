import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {performance} from 'node:perf_hooks';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {composedReliefFixture} from './composed-relief-probe.mjs';
import {buildPointZeroAngleSource} from '../shaders/webgpu/point-zero-angle-source.mjs';
import {buildParentZeroLongitudeSource} from '../shaders/webgpu/parent-zero-longitude-source.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {boundFiniteParentLongitude} from '../engine/world/parent-finite-longitude-envelope.mjs';

async function run(dawn,out){
  await mkdir(out);
  const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||ArrayBuffer.isView(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  const evidence=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const get=name=>evidence.blob(evidence.archive.cases.attribution.files['probe/'+name]);
  const uniforms=get('query-uniforms-sun-0-horizon.bin'),records=get('query-samples-sun-0-horizon.bin'),field=get('global-relief.bin');
  const selectorSource=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const window={};vm.runInNewContext(selectorSource,{window});const selector=window.EngineWgslModuleSelector;
  const canonical=get('budget-candidate-atmosphere.wgsl').toString();
  const candidate=buildParentZeroLongitudeSource(buildPointZeroAngleSource(canonical,selector.functionRange),selector);
  const fixture=composedReliefFixture(uniforms,records,field);
  const options={affineVertical:true,heightPolynomial:true,supportCrossings:true,stablePointAngles:true,finiteParentLongitude:true};
  const packet=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length));
  const model=buildComposedReliefEnvelope(packet,options),contexts=fixture.contexts.map(c=>({...c,bound:model.querySegment(c)}));
  const code=selector.selectStageModuleSource(candidate+`
struct QaCase {ro:vec4f,rd:vec4f,sampleTime:vec4f,}
@group(1) @binding(0) var<storage,read> inputs:array<QaCase>;
@group(1) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=${fixture.cases.length}u){return;}let c=inputs[gid.x];
 let pos=c.ro.xyz+c.rd.xyz*c.sampleTime.x;outputs[gid.x]=vec4f(globalReliefField(pos),0.0,0.0,1.0);
}`,'main');
  const controls=[];
  for(const x of [.49,.5,.92,1,2])for(const ratio of [-2,-1.000001,-1,-.5,0,.5,1,1.000001,2]){
    if(x<.5&&ratio===0)continue;
    controls.push({x:Math.fround(x),y:Math.fround(x*2**-12*ratio)});
  }
  for(const y of [-(2**-127),-0,0,2**-127])controls.push({x:Math.fround(.92),y});
  const angleInput=Buffer.from(new Float32Array(controls.flatMap(c=>[c.y,c.x,0,0])).buffer);
  const angleCode=selector.functionRange(candidate,'globalReliefLongitudeFinite').text+`
@group(0) @binding(0) var<storage,read> inputs:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=${controls.length}u){return;}let c=inputs[gid.x];outputs[gid.x]=vec4f(globalReliefLongitudeFinite(c.x,c.y),c.x,c.y,1.0);
}`;
  for(const [name,value]of Object.entries({'candidate.wgsl':candidate,'scalar.wgsl':code,'angles.wgsl':angleCode,
    'input.bin':fixture.input,'uniforms.bin':uniforms,'field.bin':field,'contexts.json':contexts,'cases.json':fixture.cases,
    'angles.json':controls,'angle-input.bin':angleInput,'options.json':options}))await save(name,value);
  const report={passed:false,errors:[],pipelines:[],resourcesDestroyed:0,sourceArchive:evidence.manifest.sha256,
    scope:'Sampled changed-source scalar GPU execution; not continuous visibility, image, frame time or production acceptance'};
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice(),owned=[];let closing=false,scope=true;
    device.lost.then(info=>{if(!closing)report.errors.push(info.message);});
    device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    const own=r=>(owned.push(r),r),upload=(bytes,usage,size=bytes.length)=>{
      const b=own(device.createBuffer({size,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,bytes);return b;};
    try{
      const ub=upload(uniforms,GPUBufferUsage.UNIFORM),ib=upload(fixture.input,GPUBufferUsage.STORAGE),fb=upload(field,GPUBufferUsage.STORAGE,20635844);
      const group=(pipeline,index,entries)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(index),entries:entries.map(([binding,buffer])=>({binding,resource:{buffer}}))});
      async function dispatch(shader,count,groups,name){
        const start=performance.now(),module=device.createShaderModule({code:shader});
        const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
        await save(name+'-diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
        const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
        report.pipelines.push({name,prepareMs:performance.now()-start});
        const bytes=count*16,output=upload(Buffer.from(new Uint32Array(count*4).fill(0x7fc00000).buffer),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
        const readback=own(device.createBuffer({size:bytes,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
        const e=device.createCommandEncoder(),p=e.beginComputePass();p.setPipeline(pipeline);
        groups(pipeline,output).forEach((g,i)=>p.setBindGroup(i,g));p.dispatchWorkgroups(Math.ceil(count/64));p.end();
        e.copyBufferToBuffer(output,0,readback,0,bytes);device.queue.submit([e.finish()]);
        await readback.mapAsync(GPUMapMode.READ);const actual=Buffer.from(readback.getMappedRange().slice(0));readback.unmap();
        await save(name+'.bin',actual);return actual;
      }
      const actual=await dispatch(code,fixture.cases.length,(p,o)=>[group(p,0,[[0,ub],[18,fb]]),group(p,1,[[0,ib],[1,o]])],'scalar');
      let bounded=0,unknown=0;
      for(const [i,c]of fixture.cases.entries()){
        const value=actual.readFloatLE(i*16),b=contexts[c.context].bound;
        assert.ok(Number.isFinite(value));assert.equal(actual.readFloatLE(i*16+12),1);
        assert.equal(actual.readFloatLE(i*16+4),0);assert.equal(actual.readFloatLE(i*16+8),0);
        if(b.status==='bounded'){assert.ok(b.field.min<=value&&value<=b.field.max,`scalar ${i}: ${value}`);bounded++;}else unknown++;
      }
      for(const [name,sign]of [['inside-control',-1],['outside-control',1]]){
        const context=contexts.findIndex(c=>c.name===name);assert.ok(context>=0);
        fixture.cases.forEach((c,i)=>{if(c.context===context)assert.ok(sign*actual.readFloatLE(i*16)>1000);});
      }
      const ab=upload(angleInput,GPUBufferUsage.STORAGE);
      const angles=await dispatch(angleCode,controls.length,(p,o)=>[group(p,0,[[0,ab],[1,o]])],'angles');
      controls.forEach((c,i)=>{
        const b=boundFiniteParentLongitude({min:c.y,max:c.y},{min:c.x,max:c.x}),v=angles.readFloatLE(i*16);
        assert.ok(Number.isFinite(v)&&b.min<=v&&v<=b.max,`angle ${i}: ${v}`);assert.equal(angles.readFloatLE(i*16+12),1);
      });
      report.result={samples:fixture.cases.length,bounded,unknown,angleControls:controls.length};
      assert.ok(bounded>0);const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{
      try{if(scope)report.validationError=(await device.popErrorScope())?.message??null;}
      finally{
        for(const r of owned.reverse())try{r.destroy();report.resourcesDestroyed++;}catch(error){report.errors.push(String(error));}
        closing=true;try{device.destroy();}catch(error){report.errors.push(String(error));}
        if(report.errors.length)report.passed=false;
        await save('report.json',report);
      }
    }
  });
}
const[dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
if(child==='child')await run(resolve(dawn),resolve(out));
else{
  await mkdir(resolve(out));const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),'child'],
    {deadlineMs:120000,onOutput:(kind,bytes)=>logs[kind].push(bytes)});
  for(const [kind,chunks]of Object.entries(logs))await writeFile(join(out,kind+'.log'),Buffer.concat(chunks));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
