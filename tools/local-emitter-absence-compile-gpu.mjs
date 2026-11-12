import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {buildLocalEmitterAbsenceSource} from '../shaders/webgpu/local-emitter-absence-source.mjs';

const [dawnArg,auditArg,rootArg,outArg,child]=process.argv.slice(2);
assert.ok(dawnArg&&auditArg&&rootArg&&outArg,'Usage: <Dawn> <source audit> <checkout> <new output>');
const out=resolve(outArg),root=resolve(rootArg),audit=resolve(auditArg);
const sha=b=>createHash('sha256').update(b).digest('hex');
if(child!=='child'){
  await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawnArg),audit,root,join(out,'probe'),'child'],
    {deadlineMs:90000,onOutput(name,data){logs[name].push(data);}});
  for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));
  console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}else{
  await mkdir(out);
  const save=(name,value)=>writeFile(join(out,name),typeof value==='string'?value:JSON.stringify(value,null,2),{flag:'wx'});
  const report={scope:'Three dry absent-emitter pipeline API observations only; no matched baseline, output, cold-cache or FPS qualification',
    records:[],errors:[],passed:false,defaultActivated:false};
  const api=await import(pathToFileURL(resolve(dawnArg)));Object.assign(globalThis,api.globals);
  const {loadRayTransport}=await import(pathToFileURL(join(root,'tests/helpers/ray-transport.mjs')));
  const inventory=JSON.parse(await readFile(join(audit,'report.json')));
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});
    assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:Math.min(8,adapter.limits.maxStorageTexturesPerShaderStage)}});
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device,description:adapter.info.description};
    device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
    device.pushErrorScope('validation');
    try{
      for(const kind of ['direct','specular','glass']){
        const row=inventory.records.find(r=>r.kind===kind&&!r.wet);assert.ok(row);
        const h=await loadRayTransport(kind);
        vm.runInNewContext(await readFile(join(root,'rhi/webgpu-pro-pipelines.js'),'utf8'),{window:h.window});
        const contracts=h.window.EngineWebGPUProPipelines.getProResourceContracts();
        const original=await readFile(join(audit,row.name+'-original.wgsl'),'utf8');
        const code=await readFile(join(audit,row.name+'-absent.wgsl'),'utf8');
        assert.equal(sha(original),row.originalSha256);assert.equal(sha(code),row.absentSha256);
        assert.equal(code,buildLocalEmitterAbsenceSource(original,h.window.EngineWgslModuleSelector,
          {entryPoint:kind+'Main',headlamp:false,lineLights:false}));
        await save(kind+'.wgsl',code);await save(kind+'-contracts.json',contracts);
        const entries=[contracts.sceneLayout,contracts.layouts[contracts.passLayouts[kind]],[
          {binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}},
          {binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:16}},
        ]];
        const layout=device.createPipelineLayout({bindGroupLayouts:entries.map(entries=>device.createBindGroupLayout({entries}))});
        const before=performance.now(),module=device.createShaderModule({label:kind+'-absent',code});
        const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
        await save(kind+'-diagnostics.json',messages);assert.ok(messages.every(m=>m.type!=='error'));
        const pipelineStart=performance.now();
        await device.createComputePipelineAsync({layout,compute:{module,entryPoint:kind+'Main'}});
        report.records.push({kind,sha256:sha(code),bytes:Buffer.byteLength(code),moduleMs:pipelineStart-before,pipelineMs:performance.now()-pipelineStart});
        await save(kind+'-timing.json',report.records.at(-1));
      }
      const error=await device.popErrorScope();assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{device.destroy();await save('report.json',report);}
  });
}
