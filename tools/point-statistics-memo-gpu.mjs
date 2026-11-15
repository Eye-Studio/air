import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createPointStatisticsMemoProbe } from './helpers/point-statistics-memo-probe.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { runOwnedProcess } from './helpers/owned-process-deadline.mjs';
import { buildMemoPairRecords } from './helpers/point-statistics-memo-pair-fixture.mjs';

export function buildMemoRecords(input, descriptor) {
  if (!(input instanceof Float32Array) || !input.length || input.length % 8
    || input.length > 4096 * 4 || !Number.isSafeInteger(descriptor) || descriptor < 0 || descriptor > 16777215
    || !input.every(Number.isFinite)) throw Error('Bounded finite real query stream required');
  const records = new Float32Array(input.length * 2);
  for (let at=0; at<input.length; at+=8) {
    for (let repeat=0; repeat<2; repeat++) {
      const offset=at*2+repeat*8;
      records.set(input.subarray(at,at+8),offset);
      records[offset+3]=descriptor;
      records[offset+7]=0;
    }
  }
  return records;
}

export function verifyMemoOutputs({ canonical, cached, instrumented, repeated, poisoned, aliased }, count) {
  assert.ok(Number.isSafeInteger(count) && count>0 && count<=4096);
  const size=count*32*2;
  for(const value of [canonical,cached,instrumented,repeated,poisoned]) assert.ok(Buffer.isBuffer(value)&&value.length===size);
  assert.deepEqual(cached,canonical,'Uninstrumented memo must preserve every output byte');
  assert.deepEqual(instrumented,repeated,'Private state must reset on repeated dispatch');
  assert.deepEqual(instrumented.subarray(0,size/2),instrumented.subarray(size/2),'Invocations must own independent private state');
  let changed=0;
  for(let record=0;record<count*2;record++) {
    const at=record*32;
    assert.equal(canonical.readFloatLE(at+12),1,'Every query result must overwrite poison');
    assert.deepEqual(instrumented.subarray(at,at+16),canonical.subarray(at,at+16));
    const row=record%count;
    const hits=instrumented.readFloatLE(at+16),misses=instrumented.readFloatLE(at+20);
    assert.ok(Number.isSafeInteger(hits)&&hits>=0&&Number.isSafeInteger(misses)&&misses>=0);
    assert.ok(hits+misses<=row+1,'At most one memo lookup per local query');
    if(row>0) {
      assert.ok(hits>=instrumented.readFloatLE(at-16));
      assert.ok(misses>=instrumented.readFloatLE(at-12));
    }
    for(let lane=0;lane<3;lane++) {
      assert.ok(Number.isFinite(canonical.readFloatLE(at+lane*4)));
      assert.ok(Number.isFinite(poisoned.readFloatLE(at+lane*4)));
      if(canonical.readUInt32LE(at+lane*4)!==poisoned.readUInt32LE(at+lane*4)) changed++;
    }
  }
  const final=(count-1)*32;
  const hits=instrumented.readFloatLE(final+16),misses=instrumented.readFloatLE(final+20);
  assert.ok(Number.isSafeInteger(hits)&&hits>0,'Actual repeated-cell cache hit required');
  assert.ok(Number.isSafeInteger(misses)&&misses>0,'Actual cache fill required');
  assert.ok(changed>0,'Poisoned statistics must change actual local results');
  let aliasChanged=0;
  if(aliased) {
    assert.ok(Buffer.isBuffer(aliased)&&aliased.length===size);
    for(let record=0;record<count*2;record++)for(let lane=0;lane<3;lane++) {
      const at=record*32+lane*4;assert.ok(Number.isFinite(aliased.readFloatLE(at)));
      if(aliased.readUInt32LE(at)!==canonical.readUInt32LE(at))aliasChanged++;
    }
    assert.ok(aliasChanged>0,'Descriptor-omission control must expose a real cache collision');
  }
  return {hits,misses,changed,...(aliased?{aliasChanged}:{})};
}

async function run(dawn,input,destination,{prepareOnly=false}={}) {
  const out=resolve(destination);await mkdir(out);const pins={};
  const save=async(name,value)=>{
    const bytes=typeof value==='string'?Buffer.from(value):ArrayBuffer.isView(value)
      ? Buffer.from(value.buffer,value.byteOffset,value.byteLength):Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(out,name),bytes,{flag:'wx'});
    pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  };
  const floats=async name=>{const b=await readFile(join(input,name));assert.equal(b.length%4,0);return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));};
  const frame=await floats('frame.bin'),field=await floats('logical.bin');
  assert.equal(frame.byteLength,512);assert.ok(field.byteLength<=64*1024*1024);
  assert.ok(field[0]===3||field[0]===4);const descriptor=field[15];
  assert.ok(descriptor+40<field.length);
  const pair=field[0]===4;
  const records=pair?buildMemoPairRecords(field):buildMemoRecords(await floats('records.bin'),descriptor),count=records.length/8;
  await save('frame.bin',frame);await save('logical.bin',field);await save('records.bin',records);
  for(const [name,url]of [
    ['executed-host.mjs',import.meta.url],
    ['probe-generator.mjs',new URL('./helpers/point-statistics-memo-probe.mjs',import.meta.url)],
    ['memo-transform.mjs',new URL('./research/point-statistics-memo.mjs',import.meta.url)],
    ['pair-fixture.mjs',new URL('./helpers/point-statistics-memo-pair-fixture.mjs',import.meta.url)],
  ]) await save(name,await readFile(new URL(url)));
  const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
  const source=h.manifest.buildRayPassWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),'atmosphere',{
    maxSpheres:32,worldGeometry:true,orbitalGeometry:false,globalRelief:true,
    primaryWater:false,cloudTransport:false,reliefSourceCapability:'point-pair-v3-v4'});
  const plain=createPointStatisticsMemoProbe(source,selector),diagnostic=createPointStatisticsMemoProbe(source,selector,{instrument:true});
  const sources={canonical:plain.canonical,cached:plain.cached,instrumented:diagnostic.cached,
    poisoned:plain.cached.replace('pointStatsMemoDx = dx;','pointStatsMemoDx = vec2f(-1000.0, 1000.0);'),
    ...(pair?{aliased:plain.cached.replace('vec3u(d, first.x, first.y)','vec3u(0u, first.x, first.y)')}:{})};
  assert.notEqual(sources.poisoned,sources.cached);
  if(prepareOnly) {
    for(const [kind,code]of Object.entries(sources))await save(kind+'.wgsl',code);
    const report={prepared:true,gpuExecuted:false,count,logicalVersion:field[0],descriptor,
      fieldBytes:field.byteLength,sourceBytes:Object.fromEntries(Object.entries(sources).map(([key,code])=>[key,Buffer.byteLength(code)])),pins};
    await save('prepare-report.json',report);console.log(JSON.stringify({...report,pins:undefined}));return;
  }
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const outputs={},errors=[],compiles=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),resources=[];let closing=false;
    device.addEventListener('uncapturederror',event=>errors.push(event.error.message));
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    const buffer=(data,usage)=>{
      const b=device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage:usage|GPUBufferUsage.COPY_DST});resources.push(b);
      if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;
    };
    try {
      device.pushErrorScope('validation');
      const uniform=buffer(frame,GPUBufferUsage.UNIFORM),terrain=buffer(field,GPUBufferUsage.STORAGE),queries=buffer(records,GPUBufferUsage.STORAGE);
      const size=count*32*2,result=buffer(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
      const readback=device.createBuffer({size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});resources.push(readback);
      const poison=new Uint32Array(size/4);poison.fill(0x7fc00001);
      for(const [kind,code]of Object.entries(sources)) {
        await save(kind+'.wgsl',code);
        const start=performance.now(),module=device.createShaderModule({code});
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(x=>x.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:plain.entryPoint}});
        compiles.push({kind,apiMs:performance.now()-start});
        const groups=[device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
          {binding:0,resource:{buffer:uniform}},{binding:18,resource:{buffer:terrain}}]}),
          ...[1,2].map(i=>device.createBindGroup({layout:pipeline.getBindGroupLayout(i),entries:[]})),
          device.createBindGroup({layout:pipeline.getBindGroupLayout(3),entries:[
            {binding:0,resource:{buffer:queries}},{binding:1,resource:{buffer:result}}]})];
        for(let repeat=0;repeat<(kind==='instrumented'?2:1);repeat++) {
          device.queue.writeBuffer(result,0,poison);
          const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);
          groups.forEach((group,i)=>pass.setBindGroup(i,group));pass.dispatchWorkgroups(2);pass.end();
          encoder.copyBufferToBuffer(result,0,readback,0,size);device.queue.submit([encoder.finish()]);
          await readback.mapAsync(GPUMapMode.READ);
          const key=repeat?'repeated':kind;outputs[key]=Buffer.from(readback.getMappedRange().slice(0));readback.unmap();await save(key+'.bin',outputs[key]);
        }
      }
      assert.equal(await device.popErrorScope(),null);
    } finally {await device.queue.onSubmittedWorkDone();resources.reverse().forEach(b=>b.destroy());closing=true;device.destroy();await lost;}
  });
  assert.deepEqual(errors,[]);const verified=verifyMemoOutputs(outputs,count);
  await save('report.json',{passed:true,count,logicalVersion:field[0],...verified,errors,compiles,pins,
    scope:'Repeated real v3/v4 field local-query stream; not natural ray incidence, complete roots, full-frame equality or FPS'});
  console.log(JSON.stringify({passed:true,count,...verified}));
}

const script=fileURLToPath(import.meta.url);
if(process.argv[1]&&resolve(process.argv[1])===script) {
  const [dawn,input,destination,child]=process.argv.slice(2);
  assert.ok(dawn&&input&&destination);
  assert.ok(child===undefined||child==='child'||child==='prepare');
  if(child==='prepare')await run(dawn,input,destination,{prepareOnly:true});
  else if(child==='child')await run(dawn,input,destination);
  else {
    const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[script,resolve(dawn),resolve(input),join(out,'probe'),'child'],{
      deadlineMs:90000,onOutput(stream,data){logs[stream].push(data);}});
    for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts),{flag:'wx'});
    await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2),{flag:'wx'});
    console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}
