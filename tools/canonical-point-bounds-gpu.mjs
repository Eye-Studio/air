import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {canonicalPointCoordinateBoundsWgsl} from '../shaders/webgpu/canonical-point-coordinate-bounds.mjs';
import {pointCoordinateBoundsWgsl} from '../shaders/webgpu/point-coordinate-bounds.mjs';
import {pointGpuBoundsShader} from './point-gpu-bounds-gpu.mjs';
import {pointGpuBoundsFixture,checkPointGpuBounds} from './point-gpu-bounds-fixture.mjs';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

export function canonicalPointBoundsShader(canonical,selector,count){
  const window={};vm.runInNewContext(selector,{window});const range=window.EngineWgslModuleSelector.functionRange;
  let code=pointGpuBoundsShader(canonical,selector,count);
  const original=range(canonical,'pointHeightCoordinate').text;
  assert.equal((original.match(/atan2\(/g)||[]).length,2);
  code=code.replace(range(code,'pointHeightCoordinate').text,original);
  assert.equal(code.split(pointCoordinateBoundsWgsl).length,2);
  code=code.replace(pointCoordinateBoundsWgsl,canonicalPointCoordinateBoundsWgsl);
  const unused=range(code,'pointHeightAngleFinite').text;code=code.replace(unused,'');
  assert.equal(range(code,'pointHeightCoordinate').text,original);
  return code;
}
export function checkCanonicalPointBounds(fixture,actual){
  const rows=fixture.rows.map(c=>({...c,name:c.name==='zero-angle-unknown'?'canonical-zero-angle-unknown':c.name}));
  const result=checkPointGpuBounds({...fixture,rows},actual);
  const index=fixture.rows.findIndex(c=>c.name==='zero-angle-unknown');assert.ok(index>=0);
  assert.deepEqual([0,4,8,12].map(k=>actual.readFloatLE(index*96+k)),[1,-1,1,-1]);
  return {...result,canonicalZeroAngleUnknown:true};
}
async function run(dawn,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const e=loadRocketEvidence(new URL('../docs/evidence/point-coordinate-envelope-20261111/',import.meta.url),[]);
  const canonical=p.blob(p.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
  const original=e.blob(e.archive.cases.point.files['probe/contexts.json']);
  const fixture=pointGpuBoundsFixture(JSON.parse(original));
  const selector=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const code=canonicalPointBoundsShader(canonical,selector,fixture.rows.length);
  for(const [name,value]of Object.entries({'shader.wgsl':code,'contexts.json':fixture.rows,'input.bin':fixture.input}))await save(name,value);
  const report={passed:false,errors:[],resourcesDestroyed:0,scope:'Canonical raw atan2 sampled coordinate bounds only; no full field, continuous visibility, traversal or FPS acceptance.'};
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice(),owned=[],own=r=>(owned.push(r),r);let closing=false,scope=true,mapped=null;
    const lost=device.lost.then(info=>{if(!closing)report.errors.push(info.message);});
    device.addEventListener('uncapturederror',event=>report.errors.push(event.error.message));device.pushErrorScope('validation');
    try{
      const start=performance.now(),module=device.createShaderModule({code});
      const messages=(await module.getCompilationInfo()).messages.map(({type,message})=>({type,message}));await save('diagnostics.json',messages);
      assert.ok(!messages.some(m=>m.type==='error'));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});report.prepareMs=performance.now()-start;
      const input=own(device.createBuffer({size:fixture.input.length,usage:136}));device.queue.writeBuffer(input,0,fixture.input);
      const size=fixture.rows.length*96,output=own(device.createBuffer({size,usage:140}));
      device.queue.writeBuffer(output,0,new Uint32Array(size/4).fill(0x7fc00000));
      const readback=own(device.createBuffer({size,usage:9}));
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[input,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
      pass.dispatchWorkgroups(Math.ceil(fixture.rows.length/64));pass.end();encoder.copyBufferToBuffer(output,0,readback,0,size);
      device.queue.submit([encoder.finish()]);await readback.mapAsync(1);mapped=readback;
      const actual=Buffer.from(readback.getMappedRange().slice(0));readback.unmap();mapped=null;
      await save('actual.bin',actual);report.result=checkCanonicalPointBounds(fixture,actual);
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{
      mapped?.unmap();if(scope)report.validationError=(await device.popErrorScope())?.message??null;
      for(const resource of owned.reverse())resource.destroy();report.resourcesDestroyed=owned.length;
      closing=true;device.destroy();await lost;await save('report.json',report);
    }
  });
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const[dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
  if(child==='child')await run(resolve(dawn),resolve(out));
  else{
    await mkdir(resolve(out));const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),'child'],{deadlineMs:90000,onOutput:(name,bytes)=>logs[name].push(bytes)});
    for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
    await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}
