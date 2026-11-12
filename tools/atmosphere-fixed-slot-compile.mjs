import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {buildAtmosphereFixedSlotStages} from './helpers/atmosphere-fixed-slot-stages.mjs';
import {buildAtmosphereHorizonRepairStages} from './helpers/atmosphere-horizon-repair-stages.mjs';
import {buildAtmosphereBoundedCooperativeStage} from './helpers/atmosphere-bounded-cooperative-stage.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

export const pinnedSha256='2d14fd82f81cd8877a164afb9edbb1ad147623ba33c3313f08ea80f1040f1ed5';
const sha=value=>createHash('sha256').update(value).digest('hex');
export function prepareFixedSlotSources(source,selector,{horizonRepair=false,boundedCooperative=false}={}){
  assert.equal(typeof horizonRepair,'boolean');
  assert.equal(typeof boundedCooperative,'boolean');assert.ok(!boundedCooperative||!horizonRepair);
  assert.equal(sha(source),pinnedSha256,'Pinned atmosphere fixture required');
  if(boundedCooperative)return [false,true].map(counts=>{
    const built=buildAtmosphereBoundedCooperativeStage(source,{selector,counts});
    return {name:'boundedCooperative'+(counts?'Counts':''),code:built.source,entryPoint:built.entryPoint};
  });
  const built=(horizonRepair?buildAtmosphereHorizonRepairStages:buildAtmosphereFixedSlotStages)(source,{selector});
  assert.equal(built.controlBytes,32);assert.equal(built.recordBytes,64);
  return (horizonRepair?['gather','query','fastResolve','repair']:['gather','query','resolve']).map(name=>({name,code:built[name],
    entryPoint:name==='query'?'qaAtmosphereScalarQueries':'atmosphereMain'}));
}

async function run(dawn,out){
  await mkdir(out);
  const save=(name,value)=>writeFile(join(out,name),typeof value==='string'?value:JSON.stringify(value,null,2),{flag:'wx'});
  const source=await readFile(new URL('../docs/evidence/atmosphere-tiled-full-frame-20261112/budget-canonical-atmosphere.wgsl',import.meta.url),'utf8');
  const window={};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  assert.ok(process.env.AIR_ATMOSPHERE_HORIZON_REPAIR===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_HORIZON_REPAIR));
  const horizonRepair=process.env.AIR_ATMOSPHERE_HORIZON_REPAIR==='1';
  assert.ok(process.env.AIR_ATMOSPHERE_BOUNDED_COOPERATIVE===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_BOUNDED_COOPERATIVE));
  const boundedCooperative=process.env.AIR_ATMOSPHERE_BOUNDED_COOPERATIVE==='1';
  const stages=prepareFixedSlotSources(source,window.EngineWgslModuleSelector,{horizonRepair,boundedCooperative});
  await save('canonical-atmosphere.wgsl',source);
  for(const stage of stages)await save(stage.name+'.wgsl',stage.code);
  const report={passed:false,scope:'OFF auto-layout compilation only; NOT explicit-RHI, dispatch, HDR or performance acceptance',
    sourceSha256:pinnedSha256,horizonRepair,boundedCooperative,stages:[],errors:[],allocatedBuffers:0,allocatedTextures:0};
  const api=await import(pathToFileURL(resolve(dawn)));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    report.adapter=Object.fromEntries(['vendor','device','architecture','description'].map(k=>[k,adapter.info[k]]));
    assert.ok(adapter.limits.maxStorageTexturesPerShaderStage>=8);
    const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:8}});
    report.limits={maxStorageTexturesPerShaderStage:device.limits.maxStorageTexturesPerShaderStage,
      maxStorageBuffersPerShaderStage:device.limits.maxStorageBuffersPerShaderStage};
    let closing=false;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push('device lost: '+i.message);});
    device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
    try{
      for(const stage of stages){
        const record={name:stage.name,entryPoint:stage.entryPoint,sha256:sha(stage.code),bytes:Buffer.byteLength(stage.code)};
        report.stages.push(record);device.pushErrorScope('validation');
        try{
          const start=performance.now(),module=device.createShaderModule({label:'qa-fixed-'+stage.name,code:stage.code});
          const info=await module.getCompilationInfo();record.moduleWallMs=performance.now()-start;
          const diagnostics=info.messages.map(m=>({type:m.type,message:m.message,lineNum:m.lineNum,linePos:m.linePos,offset:m.offset,length:m.length}));
          await save(stage.name+'-diagnostics.json',diagnostics);
          assert.ok(!diagnostics.some(m=>m.type==='error'),'Shader errors in '+stage.name);
          const before=performance.now();
          await device.createComputePipelineAsync({label:'qa-fixed-'+stage.name,layout:'auto',compute:{module,entryPoint:stage.entryPoint}});
          record.pipelineWallMs=performance.now()-before;record.compiled=true;
        }finally{
          const error=await device.popErrorScope();record.validationError=error?.message??null;
          await save(stage.name+'-compile.json',record);assert.equal(error,null,error?.message);
        }
      }
      assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{
      closing=true;device.destroy();await lost;report.deviceDestroyed=true;
      await save('report.json',report);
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
