import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {specializeRegionalReliefSource,assertRegionalReliefPacket} from './research/regional-relief-source.mjs';
import {specializeOverviewReliefSource} from '../shaders/webgpu/overview-relief-source.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

async function run(dawn,input,destination){
  const out=resolve(destination);await mkdir(out);
  const pins={},save=async(name,data)=>{
    const bytes=typeof data==='string'?Buffer.from(data):Buffer.isBuffer(data)?data:
      ArrayBuffer.isView(data)?Buffer.from(data.buffer,data.byteOffset,data.byteLength):Buffer.from(JSON.stringify(data,null,2));
    await writeFile(join(out,name),bytes,{flag:'wx'});
    pins[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  };
  const raw=await readFile(resolve(input)),packet=new Float32Array(raw.buffer,raw.byteOffset,raw.byteLength/4);
  const coarseOnly=process.env.AIR_REGIONAL_COARSE_PROBE==='1';
  const admission=assertRegionalReliefPacket(packet);assert.equal(admission.hasFine,!coarseOnly);
  await save('relief.bin',raw);await save('admission.json',admission);
  const coordinates=[-.001,0,.0001,.2499,.5,1,5,9,9.5,9.75,9.9999,10,10.001];
  const rows=[];for(const y of coordinates)for(const x of coordinates)
    rows.push(coarseOnly?-180+x*36:packet[11]*5-180+x,
      coarseOnly?90-y*18:90-packet[12]*5-y);
  const positions=new Float32Array(rows),count=rows.length/2;await save('positions.bin',positions);
  const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
  const params={maxSpheres:32,worldGeometry:true,globalRelief:true,orbitalGeometry:false,
    primaryWater:false,cloudTransport:false,lineLighting:false};
  const canonical=h.manifest.buildDirectTransportWGSL(h.ray,params).files['direct-lighting.wgsl'];
  const sources={baseline:canonical,regional:specializeRegionalReliefSource(canonical,h.builder.functionRange),
    rejectedOverview:specializeOverviewReliefSource(canonical,h.builder.functionRange)};
  const entry=`
@group(3) @binding(0) var<storage,read> finePositions: array<vec2f>;
@group(3) @binding(1) var<storage,read_write> fineResults: array<vec4f>;
@compute @workgroup_size(64)
fn regionalFineMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= arrayLength(&finePositions)) { return; }
  let ll=finePositions[gid.x];
  fineResults[gid.x]=vec4f(select(0.0,1.0,globalReliefEnabled()),
    globalReliefSampleHeight(ll.y,ll.x),
    globalReliefFineWeight(globalReliefFineCoordinate(ll.y,ll.x)),
    globalReliefCoarseHeight(ll.y,ll.x));
}`;
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const errors=[],compiles=[],outputs={};
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),resources=[];let closing=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const lost=device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    const buffer=(bytes,usage)=>{
      const size=typeof bytes==='number'?bytes:bytes.byteLength;
      const b=device.createBuffer({size,usage:usage|(typeof bytes==='number'?0:GPUBufferUsage.COPY_DST)});
      resources.push(b);if(typeof bytes!=='number')device.queue.writeBuffer(b,0,bytes);return b;
    };
    try{
      device.pushErrorScope('validation');
      const relief=buffer(raw,GPUBufferUsage.STORAGE),inputBuffer=buffer(positions,GPUBufferUsage.STORAGE);
      const result=buffer(count*16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
      const readback=buffer(count*16,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
      for(const [name,source]of Object.entries(sources)){
        const code=selector.selectStageModuleSource(source+entry,'regionalFineMain');await save(name+'.wgsl',code);
        const start=performance.now(),module=device.createShaderModule({code});
        assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'regionalFineMain'}});
        compiles.push({name,ms:performance.now()-start});
        const scene=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:18,resource:{buffer:relief}}]});
        const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(3),entries:[
          {binding:0,resource:{buffer:inputBuffer}},{binding:1,resource:{buffer:result}}]});
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,scene);
        for(const i of [1,2])pass.setBindGroup(i,device.createBindGroup({layout:pipeline.getBindGroupLayout(i),entries:[]}));
        pass.setBindGroup(3,group);pass.dispatchWorkgroups(Math.ceil(count/64));pass.end();
        encoder.copyBufferToBuffer(result,0,readback,0,count*16);device.queue.submit([encoder.finish()]);
        await readback.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(readback.getMappedRange().slice(0));readback.unmap();
        outputs[name]=bytes;await save(name+'.bin',bytes);
      }
      assert.equal(await device.popErrorScope(),null);
    }finally{
      await device.queue.onSubmittedWorkDone();resources.forEach(b=>b.destroy());closing=true;device.destroy();await lost;
    }
  });
  assert.deepEqual(errors,[]);assert.deepEqual(outputs.regional,outputs.baseline);
  let fineWitnesses=0,rejectionWitnesses=0;
  for(let i=0;i<count;i++){
    const at=i*16;assert.equal(outputs.regional.readFloatLE(at),1);
    assert.equal(outputs.rejectedOverview.readFloatLE(at),coarseOnly?1:0);
    if(outputs.regional.readFloatLE(at+8)>.1&&Math.abs(outputs.regional.readFloatLE(at+4)-outputs.regional.readFloatLE(at+12))>.01)fineWitnesses++;
    if(outputs.regional.readFloatLE(at+4)!==outputs.rejectedOverview.readFloatLE(at+4))rejectionWitnesses++;
  }
  if(coarseOnly){
    assert.equal(fineWitnesses,0);assert.equal(rejectionWitnesses,0);
    assert.deepEqual(outputs.rejectedOverview,outputs.baseline);
  }else{assert.ok(fineWitnesses>10);assert.ok(rejectionWitnesses>10);}
  await save('report.json',{passed:true,count,coarseOnly,fineWitnesses,rejectionWitnesses,compiles,errors,pins,
    scope:'Actual regional parent-v1 fine height samples/header/edge weights; not scene image or FPS'});
  console.log(JSON.stringify({passed:true,count,fineWitnesses,rejectionWitnesses,compiles}));
}
const [dawn,input,destination,child]=process.argv.slice(2);
if(child==='child')await run(dawn,input,destination);
else{
  assert.ok(dawn&&input&&destination);const out=resolve(destination);await mkdir(out);
  const logs={stdout:[],stderr:[]},owner=await runOwnedProcess(process.execPath,
    [fileURLToPath(import.meta.url),resolve(dawn),resolve(input),join(out,'probe'),'child'],
    {deadlineMs:90000,onOutput(stream,data){logs[stream].push(data);}});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
