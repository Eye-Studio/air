import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {buildAtmosphereScalarValidationStage} from './helpers/atmosphere-scalar-query-stage.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

export function validationCases(){
  const variants=[['negative-hit',{},0],['positive-hit',{value:12.5},0],
    ['zero',{value:0},0],['negative-zero',{bits:0x80000000},0],
    ['wrong-result',{queryBits:0x41480000},1],['stale-record',{recordEpoch:6},1],
    ['stale-query',{queryEpoch:6},1],['missing-original-ready',{ready:false},1],
    ['missing-query-ready',{queryEpoch:0},1],['zero-header-epoch',{epoch:0},1],
    ['nan-ready',{bits:0x7fc00000},1],['positive-infinity-ready',{bits:0x7f800000},1],
    ['negative-infinity-ready',{bits:0xff800000},1],['inactive-x',{count:0,bits:0x7fc00000},0],
    ['count-clamped-to-capacity',{count:3,queryEpoch:0},1]];
  return variants.map(([name,options,expected])=>{
    const bytes=Buffer.alloc(96),v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const epoch=options.epoch??7;
    v.setUint32(0,options.count??1,true);v.setUint32(8,epoch,true);
    [0,0,1,1].forEach((x,i)=>v.setUint32(16+i*4,x,true));
    v.setFloat32(44,options.value??-1,true);
    if(options.bits!==undefined)v.setUint32(44,options.bits,true);
    v.setUint32(72,options.ready===false?0:0x80000000,true);
    v.setUint32(76,0x41514752,true);
    v.setUint32(84,options.recordEpoch??7,true);
    v.setUint32(88,options.queryBits??v.getUint32(44,true),true);
    v.setUint32(92,options.queryEpoch??7,true);
    return {name,bytes,expected};
  });
}

export function checkValidationReadback(input,output,expected){
  assert.equal(output.length,96);
  assert.equal(output.readUInt32LE(4),expected,'Mismatch count');
  const unchanged=Buffer.from(output);unchanged.writeUInt32LE(input.readUInt32LE(4),4);
  assert.ok(unchanged.equals(input),'Validator modified non-counter bytes');
}

async function run(dawn,out){
  await mkdir(out);
  const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  const source=await readFile(new URL('../docs/evidence/atmosphere-tiled-full-frame-20261112/budget-canonical-atmosphere.wgsl',import.meta.url),'utf8');
  const window={};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const built=buildAtmosphereScalarValidationStage(source,{selector:window.EngineWgslModuleSelector,tiled:true});
  await save('canonical-atmosphere.wgsl',source);await save('validator.wgsl',built.source);
  const api=await import(pathToFileURL(resolve(dawn)));Object.assign(globalThis,api.globals);
  const report={passed:false,scope:'OFF scalar validator only; no scene queries, consumer, HDR or runtime acceptance',
    sourceSha256:createHash('sha256').update(source).digest('hex'),cases:[],errors:[]};
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    report.adapter=Object.fromEntries(['vendor','device','architecture','description'].map(k=>[k,adapter.info[k]]));
    const device=await adapter.requestDevice(),owned=[];let closing=false,scope=true;
    device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});
    device.pushErrorScope('validation');
    try{
      const module=device.createShaderModule({code:built.source});
      const diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
      await save('diagnostics.json',diagnostics);assert.ok(!diagnostics.some(m=>m.type==='error'));
      const start=performance.now();
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:built.entryPoint}});
      report.pipelineWallMs=performance.now()-start;
      const empty=[0,1].map(index=>device.createBindGroup({layout:pipeline.getBindGroupLayout(index),entries:[]}));
      const encoder=device.createCommandEncoder(),cases=validationCases();
      for(const item of cases){
        item.storage=device.createBuffer({size:96,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});owned.push(item.storage);
        item.read=device.createBuffer({size:96,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});owned.push(item.read);
        device.queue.writeBuffer(item.storage,0,item.bytes);
        const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(2),entries:[{binding:0,resource:{buffer:item.storage}}]});
        const pass=encoder.beginComputePass({label:item.name});
        try{pass.setPipeline(pipeline);empty.forEach((g,i)=>pass.setBindGroup(i,g));pass.setBindGroup(2,group);
          // Extra X groups and Y/Z lanes must not duplicate validation or touch tails.
          pass.dispatchWorkgroups(2,2,2);
        }finally{pass.end();}
        encoder.copyBufferToBuffer(item.storage,0,item.read,0,96);
      }
      device.queue.submit([encoder.finish()]);
      for(const item of cases){
        await item.read.mapAsync(GPUMapMode.READ);let bytes;
        try{bytes=Buffer.from(item.read.getMappedRange().slice(0));}finally{item.read.unmap();}
        await save(item.name+'-input.bin',item.bytes);await save(item.name+'-actual.bin',bytes);
        checkValidationReadback(item.bytes,bytes,item.expected);
        report.cases.push({name:item.name,expected:item.expected,actual:bytes.readUInt32LE(4),unchangedOtherBytes:true});
      }
      const error=await device.popErrorScope();scope=false;assert.equal(error,null,error?.message);
      assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{
      await device.queue.onSubmittedWorkDone();
      if(scope)report.validationError=(await device.popErrorScope())?.message??null;
      for(const resource of owned.reverse())resource.destroy();report.resourcesDestroyed=owned.length;
      closing=true;device.destroy();await lost;await save('report.json',report);
    }
  });
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
  if(child==='child')await run(dawn,out);
  else{
    const root=resolve(out);await mkdir(root);const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(root,'probe'),'child'],
      {deadlineMs:120000,onOutput:(name,bytes)=>logs[name].push(bytes)});
    for(const [name,parts]of Object.entries(logs))await writeFile(join(root,name+'.log'),Buffer.concat(parts));
    await writeFile(join(root,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));
    if(!owner.passed)process.exitCode=1;
  }
}
