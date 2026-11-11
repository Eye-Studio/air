import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {buildAtmosphereQuerySamples} from './helpers/atmosphere-query-samples.mjs';

async function run(dawn,input,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'?v:JSON.stringify(v,null,2),{flag:'wx'});
  const window={};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const source=await readFile(input,'utf8'),built=buildAtmosphereQuerySamples(source,{selector:window.EngineWgslModuleSelector});await save('samples.wgsl',built.source);
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    assert.ok(adapter.limits.maxStorageTexturesPerShaderStage>=8);
    const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:8}}),report={passed:false,errors:[],scope:'Actual sample shader pipeline compilation only; no dispatch/image/performance acceptance'};
    let closing=false;const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
    device.pushErrorScope('validation');let scope=true;
    try{
      const module=device.createShaderModule({code:built.source}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
      await save('diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
      const begin=performance.now();await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'atmosphereMain'}});report.pipelineWallMs=performance.now()-begin;
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope){scope=false;report.validationError=(await device.popErrorScope())?.message??null;}closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const [dawn,input,out,child]=process.argv.slice(2);assert.ok(dawn&&input&&out);
if(child==='child')await run(resolve(dawn),resolve(input),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(input),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}
