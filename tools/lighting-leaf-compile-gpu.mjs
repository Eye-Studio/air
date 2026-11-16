import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {executeLocalEmitterPair} from './helpers/local-emitter-execution.mjs';
import {archivedLocalEmitterReference} from './helpers/archived-local-emitter-reference.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
async function run(dawn,out,root){
  assert.ok(process.env.AIR_LOCAL_EMITTER_EXECUTION===undefined||['0','1'].includes(process.env.AIR_LOCAL_EMITTER_EXECUTION));
  const execute=process.env.AIR_LOCAL_EMITTER_EXECUTION==='1';
  assert.ok(process.env.AIR_LOCAL_EMITTER_WET===undefined||['0','1'].includes(process.env.AIR_LOCAL_EMITTER_WET));
  const wet=process.env.AIR_LOCAL_EMITTER_WET==='1';assert.ok(!wet||execute,'Wet probe requires actual execution');
  assert.ok(process.env.AIR_LOCAL_SHADOW_METHOD===undefined||process.env.AIR_LOCAL_SHADOW_METHOD==='3');
  const specialize=process.env.AIR_LOCAL_SHADOW_METHOD==='3';
  assert.ok(process.env.AIR_LOCAL_VISIBILITY_LOOP===undefined||['0','1'].includes(process.env.AIR_LOCAL_VISIBILITY_LOOP));
  const visibilityLoop=process.env.AIR_LOCAL_VISIBILITY_LOOP==='1';
  assert.ok(process.env.AIR_HEADLAMP_QUERY_LOOP===undefined||['0','1'].includes(process.env.AIR_HEADLAMP_QUERY_LOOP));
  const headlampLoop=process.env.AIR_HEADLAMP_QUERY_LOOP==='1';
  assert.ok(process.env.AIR_LOCAL_EMITTER_ABSENCE===undefined||['0','1'].includes(process.env.AIR_LOCAL_EMITTER_ABSENCE));
  const absence=process.env.AIR_LOCAL_EMITTER_ABSENCE==='1';
  assert.ok(process.env.AIR_COARSE_ROW_SHARING===undefined||['0','1'].includes(process.env.AIR_COARSE_ROW_SHARING));
  const coarseRows=process.env.AIR_COARSE_ROW_SHARING==='1';
  assert.ok(!coarseRows||!execute&&!wet&&!specialize&&!visibilityLoop&&!headlampLoop&&!absence,
    'Coarse row sharing requires an isolated dry compile probe');
  assert.ok(!absence||execute&&!specialize&&!visibilityLoop&&!headlampLoop,'Emitter absence requires isolated execution');
  assert.ok(!headlampLoop||execute&&!specialize&&!visibilityLoop,'Headlamp query loop requires isolated execution');
  assert.ok(!visibilityLoop||execute&&!specialize&&!wet,'Visibility loop requires isolated dry execution');
  const kind=process.env.AIR_LOCAL_EMITTER_KIND??'specular';assert.ok(['direct','specular'].includes(kind));
  assert.ok(kind!=='direct'||coarseRows||!wet&&execute&&(specialize||visibilityLoop||headlampLoop||absence),'Direct probe requires isolated dry execution');
  assert.ok(!specialize||execute,'Method probe requires execution');
  await mkdir(out);
  const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||ArrayBuffer.isView(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  if(execute)await save('execution-helper.mjs',await readFile(new URL('./helpers/local-emitter-execution.mjs',import.meta.url)));
  if(kind==='direct')await save('direct-seed-helper.mjs',await readFile(new URL('./helpers/direct-local-emitter-seed.mjs',import.meta.url)));
  const {loadRayTransport}=await import(pathToFileURL(join(root,'tests/helpers/ray-transport.mjs')));
  const h=await loadRayTransport(kind);
  const params={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:wet,lineLighting:true,
    globalRelief:true,cloudTransport:false,proPrimarySkyMiss:true,reliefDirectionalBounds:!wet,
    solarParentDirectionalBounds:!wet,reliefSourceCapability:wet?'full':'point-pair-v3-v4',cooperativeAtmosphere:false};
  const ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  const canonical=h.manifest[kind==='direct'?'buildDirectTransportWGSL':'buildSpecularTransportWGSL'](ray,params);
  const localFile=kind+'-lighting.wgsl',entryPoint=kind+'Main',code=canonical.files[localFile];
  assert.equal(sha(code),coarseRows&&kind==='specular'?'da435d94f653844a1d4443cc305ae01dc26741d65afdd62f2ffe383406a6c9c7':kind==='direct'?'2ed0bde53b501c175a9e6f910bdec049e9ecb779b4aedae3e178a71b2a969cbd'
    :wet?'93ef9d0c164349aeb540c1469d7d24631c0b4853701e8ab94b4b8db2c79844b1'
    :'8a37de050cf6020e23576727a20b0e0c30048214c5b3939da9de0ec2cadaca42','Must reproduce canonical source');
  if(wet)for(const[name,value]of [['INACTIVE',0],['OPAQUE',1],['SKY',2],['EXHAUSTED',3],['UNSUPPORTED',4]])
    assert.ok(code.includes(`const WATER_SEC_${name}: u32 = ${value}u;`),'Water status contract');
  const candidate=specialize||visibilityLoop||headlampLoop||absence||coarseRows?canonical:h.window.EngineLightingStageBuilder.splitLocalEmitterStages(canonical,kind);
  assert.equal(candidate.manifest.bytesPerPixel,canonical.manifest.bytesPerPixel);
  assert.deepEqual(candidate.manifest.layouts,canonical.manifest.layouts);
  for(const [name,source]of Object.entries(canonical.files))if(name!==localFile)
    assert.equal(candidate.files[name],source,'Unrelated transport source must remain unchanged: '+name);
  const files=Object.entries(candidate.files).filter(([name])=>name===localFile||!(name in canonical.files));
  assert.equal(files.length,specialize||visibilityLoop||headlampLoop||absence||coarseRows?1:3,'Expected local stages');
  let programs=[['canonical',code],...files],reference=null;
  if(coarseRows){
    const {shareCoarseReliefRows}=await import('../shaders/webgpu/coarse-relief-row-sharing.mjs');
    programs=[['canonical',code],['coarse-row-sharing',shareCoarseReliefRows(code,h.window.EngineWgslModuleSelector)]];
    await save('coarse-relief-row-sharing.mjs',await readFile(new URL('../shaders/webgpu/coarse-relief-row-sharing.mjs',import.meta.url)));
    await save('driver.mjs',await readFile(fileURLToPath(import.meta.url)));
  }
  if(absence){
    const {buildLocalEmitterAbsenceSource,validateLocalEmitterAbsenceUniforms}=await import('../shaders/webgpu/local-emitter-absence-source.mjs');
    const policy={headlamp:false,lineLights:false};
    const result=buildLocalEmitterAbsenceSource(code,h.window.EngineWgslModuleSelector,{entryPoint,...policy});
    validateLocalEmitterAbsenceUniforms(policy,{playerLightIntensity:Math.fround(.001),lineLightCount:0});
    programs=[['canonical',code],['local-emitter-absence',result]];
    await save('local-emitter-absence-source.mjs',await readFile(new URL('../shaders/webgpu/local-emitter-absence-source.mjs',import.meta.url)));
    await save('driver.mjs',await readFile(fileURLToPath(import.meta.url)));
  }
  if(headlampLoop){
    const {buildHeadlampQueryLoopSource}=await import('../shaders/webgpu/headlamp-query-loop-source.mjs');
    const transformed=buildHeadlampQueryLoopSource(code,h.window.EngineWgslModuleSelector.functionRange);
    const result=h.window.EngineWgslModuleSelector.selectStageModuleSource(transformed,entryPoint);
    assert.notEqual(result,code);
    programs=[['canonical',code],['headlamp-query-loop',result]];
    await save('headlamp-query-loop-source.mjs',await readFile(new URL('../shaders/webgpu/headlamp-query-loop-source.mjs',import.meta.url)));
    await save('driver.mjs',await readFile(fileURLToPath(import.meta.url)));
  }
  if(visibilityLoop){
    const {buildLocalVisibilityLoopSource}=await import('../shaders/webgpu/local-visibility-loop-source.mjs');
    const result=buildLocalVisibilityLoopSource(code,h.window.EngineWgslModuleSelector.functionRange);
    assert.equal(typeof result,'string');assert.notEqual(result,code);
    programs=[['canonical',code],['visibility-loop',result]];
    await save('visibility-loop-builder.mjs',await readFile(new URL('../shaders/webgpu/local-visibility-loop-source.mjs',import.meta.url)));
    await save('driver.mjs',await readFile(fileURLToPath(import.meta.url)));
  }
  if(specialize){
    const factory=await readFile(join(root,'shaders/webgpu/local-shadow-method.js'),'utf8');
    await save('local-shadow-method.js',factory);vm.runInNewContext(factory,{window:h.window});
    const specialized=h.window.EngineLocalShadowMethod.specialize(code,3,entryPoint);
    programs=kind==='direct'||wet?[['canonical',code],['analytic-combined',specialized]]:[['analytic-combined',specialized]];
    if(kind==='specular'&&!wet){
      reference=archivedLocalEmitterReference();reference.assertSource(code);
      await save('reference-identity.json',reference.identity);
    }
    await save('reference-original.wgsl',code);
    await save('method-choice.json',{method:3,...h.window.EngineLocalShadowMethod.classify(3)});
  }
  await save('parameters.json',params);await save('canonical-manifest.json',canonical.manifest);await save('candidate-manifest.json',candidate.manifest);
  const api=await import(pathToFileURL(resolve(dawn)));Object.assign(globalThis,api.globals);
  const report={scope:'Serial pipeline compilation only, not shader execution, full RHI startup, cold-cache or browser FPS',
    records:[],errors:[],passed:false,...(visibilityLoop?{visibilityLoop:true,defaultActivated:false}:{}),
    ...(headlampLoop?{headlampQueryLoop:true,defaultActivated:false}:{}),
    ...(absence?{emitterAbsence:true,defaultActivated:false}:{})};
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const requiredLimits={maxStorageTexturesPerShaderStage:Math.min(8,adapter.limits.maxStorageTexturesPerShaderStage)};
    const device=await adapter.requestDevice({requiredLimits});
    report.adapter=Object.fromEntries(['vendor','device','description','architecture'].map(k=>[k,adapter.info[k]]));
    report.requiredLimits=requiredLimits;
    report.enabledLimits={maxStorageBuffersPerShaderStage:device.limits.maxStorageBuffersPerShaderStage,
      maxStorageTexturesPerShaderStage:device.limits.maxStorageTexturesPerShaderStage};
    device.addEventListener('uncapturederror',event=>report.errors.push(event.error.message));
    let closing=false;const lost=device.lost.then(info=>{if(!closing)report.errors.push(info.message);});
    device.pushErrorScope('validation');let scopeOpen=true;
    try{
      vm.runInNewContext(await readFile(join(root,'rhi/webgpu-pro-pipelines.js'),'utf8'),{window:h.window});
      const contracts=h.window.EngineWebGPUProPipelines.getProResourceContracts();
      reference?.assertContracts(contracts);
      await save('contracts.json',contracts);
      const bindGroupLayouts=[
        device.createBindGroupLayout({entries:contracts.sceneLayout}),
        device.createBindGroupLayout({entries:contracts.layouts[contracts.passLayouts[kind]]}),
        device.createBindGroupLayout({entries:[
          {binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}},
          {binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform',hasDynamicOffset:true,minBindingSize:16}},
        ]}),
      ];
      const layout=device.createPipelineLayout({bindGroupLayouts:bindGroupLayouts}),pipelines=[];
      for(const [index,[name,source]]of programs.entries()){
        const label=index===0&&!specialize?'canonical':name;
        await save(label+'.wgsl',source);const before=performance.now();
        const module=device.createShaderModule({label,code:source});
        const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
        await save(label+'-diagnostics.json',messages);assert.ok(messages.every(m=>m.type!=='error'));
        const moduleMs=performance.now()-before,pipelineStart=performance.now();
        pipelines.push(await device.createComputePipelineAsync({label,layout,compute:{module,entryPoint}}));
        const record={label,sha256:sha(source),bytes:Buffer.byteLength(source),moduleMs,pipelineMs:performance.now()-pipelineStart};
        report.records.push(record);await save(label+'-timing.json',record);
        if((kind==='direct'||wet&&specialize)&&index===0){
          await executeLocalEmitterPair({device,contracts,layouts:bindGroupLayouts,pipelines,manifest:candidate.manifest,
            save:(name,value)=>save('baseline-'+name,value),method:3,baselineOnly:true});
        }
      }
      if(execute){
        report.scope=`Compilation and ${candidate.manifest.bytesPerPixel}B ${kind} kernel execution only; not full-RHI/FPS or cold-cache acceptance`;
        if(reference)report.reference=reference.identity;
        report.execution=await executeLocalEmitterPair({device,contracts,layouts:bindGroupLayouts,pipelines,manifest:candidate.manifest,save,reference,method:specialize?3:null,methodBoundaries:visibilityLoop,headlampBoundaries:headlampLoop,absenceOnly:absence});
      }
      const validation=await device.popErrorScope();scopeOpen=false;
      assert.equal(validation,null);assert.deepEqual(report.errors,[]);
      if(!reference)report.canonicalMs=report.records[0].moduleMs+report.records[0].pipelineMs;
      report.candidateTotalMs=report.records.slice(reference?0:1).reduce((sum,r)=>sum+r.moduleMs+r.pipelineMs,0);
      report.passed=true;
    }finally{
      if(scopeOpen){const error=await device.popErrorScope();report.validationError=error?.message??null;}
      closing=true;device.destroy();await lost;await save('report.json',report);
    }
  });
}
const [dawn,out,root,child]=process.argv.slice(2);assert.ok(dawn&&out&&root);
if(child==='child')await run(dawn,out,root);
else{
  const target=resolve(out);await mkdir(target);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(target,'probe'),resolve(root),'child'],
    {deadlineMs:600000,onOutput(name,data){logs[name].push(data);}});
  for(const[name,parts]of Object.entries(logs))await writeFile(join(target,name+'.log'),Buffer.concat(parts));
  await writeFile(join(target,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
