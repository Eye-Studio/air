import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isAbsolute, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildPointSkyControllerProgram} from './point-sky-controller-gpu.mjs';
import {buildIndirectSkyContinuation} from '../shaders/webgpu/indirect-sky-continuation.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export async function run([dawn, output, mode='compile']) {
  assert.ok(['compile','smoke','hit-reference','composed-reference'].includes(mode));
  assert.ok(isAbsolute(dawn) && isAbsolute(output));
  await mkdir(output);
  const p = await buildPointSkyControllerProgram();
  const graph = buildIndirectSkyContinuation({...p, bodyRadius:6371000,
    sceneLayout:{entries:p.contracts.sceneLayout}, indirectLayout:{entries:p.contracts.layouts.indirect},
    fieldLayout:{entries:[{binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},
      {binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:80}}]}});
  let referenceStage=null;
  if(['hit-reference','composed-reference'].includes(mode)) {
    const {buildIndirectHitReference}=await import('../shaders/webgpu/indirect-hit-reference.mjs');
    referenceStage=buildIndirectHitReference({...p,sceneLayout:{entries:p.contracts.sceneLayout}});
  }
  let skyReference=null;
  if(mode==='composed-reference') {
    const {buildIndirectSkyReference}=await import('../shaders/webgpu/indirect-sky-reference.mjs');
    skyReference=buildIndirectSkyReference({...p,sceneLayout:{entries:p.contracts.sceneLayout}});
  }
  const stages=[...graph.stages,...(referenceStage?[referenceStage]:[]),...(skyReference?.stages??[])];
  const save = (name, value) => writeFile(join(output,name),typeof value==='string'?value
    :ArrayBuffer.isView(value)?Buffer.from(value.buffer,value.byteOffset,value.byteLength):JSON.stringify(value,null,2),{flag:'wx'});
  await save('manifest.json',graph.manifest);
  for (const path of ['tools/compile-indirect-sky-continuation.mjs','shaders/webgpu/indirect-sky-continuation.mjs',
    'tools/point-sky-controller-gpu.mjs','tools/helpers/indirect-sky-continuation-smoke.mjs',
    'tools/helpers/controlled-scene-buffers.mjs','tools/helpers/indirect-hit-validation.mjs',
    'tools/helpers/indirect-sky-reference-runner.mjs',
    ...(referenceStage?['shaders/webgpu/indirect-hit-reference.mjs']:[]),
    ...(skyReference?['shaders/webgpu/indirect-sky-reference.mjs','shaders/webgpu/point-sky-ray-query-graph.mjs',
      'shaders/webgpu/point-sky-query-graph.mjs','shaders/webgpu/phase-factored-sky-field.mjs']:[])]) {
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url),'utf8'));
  }
  if(skyReference)await save('sky-reference-manifest.json',skyReference.manifest);
  for (const s of stages) {
    await save(s.id+'.wgsl',s.code);
    await save(s.id+'-request.json',{entryPoint:s.entryPoint,bindGroups:s.bindGroups,
      sha256:createHash('sha256').update(s.code).digest('hex')});
  }
  const api=await import(pathToFileURL(dawn).href);
  Object.assign(globalThis,api.globals);
  const records=[], errors=[];let smoke=null;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});
    assert.ok(adapter && !adapter.info.isFallbackAdapter);
    await save('adapter.json',Object.fromEntries(['vendor','architecture','device','description','isFallbackAdapter']
      .map(key=>[key,adapter.info[key] ?? null])));
    const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:6}});
    const listener=e=>errors.push(String(e.error.message));
    device.addEventListener('uncapturederror',listener);
    let closing=false, scoped=false;
    const lost=device.lost.then(info=>{if(!closing || info.reason!=='destroyed')errors.push(String(info.message));});
    const progress=async(stage,phase)=>writeFile(join(output,'progress.json'),JSON.stringify({stage,phase}));
    try {
      device.pushErrorScope('validation'); scoped=true;
      const compiled=new Map(), pipelines=new Map();
      for (const stage of stages) {
        const sha256=createHash('sha256').update(stage.code).digest('hex');
        if (compiled.has(sha256)) {
          const prior=compiled.get(sha256);
          assert.equal(stage.entryPoint,prior.entryPoint);
          assert.deepEqual(stage.bindGroups,prior.bindGroups);
          records.push({id:stage.id,reuses:prior.id,sha256});
          pipelines.set(stage.id,pipelines.get(prior.id));
          continue;
        }
        await progress(stage.id,'createShaderModule');
        const start=performance.now();
        const module=device.createShaderModule({code:stage.code});
        await progress(stage.id,'getCompilationInfo');
        const messages=(await module.getCompilationInfo()).messages;
        assert.deepEqual(messages.filter(m=>m.type==='error'),[]);
        const moduleMs=performance.now()-start;
        await progress(stage.id,'createComputePipelineAsync');
        const layout=device.createPipelineLayout({bindGroupLayouts:stage.bindGroups.map(g=>device.createBindGroupLayout(g))});
        const pipelineStart=performance.now();
        const pipeline=await device.createComputePipelineAsync({layout,compute:{module,entryPoint:stage.entryPoint}});
        pipelines.set(stage.id,pipeline);
        const record={id:stage.id,sha256,bytes:Buffer.byteLength(stage.code),moduleMs,
          pipelineMs:performance.now()-pipelineStart,totalMs:performance.now()-start,
          entryPoint:stage.entryPoint,bindGroups:stage.bindGroups};
        records.push(record); compiled.set(sha256,record);
        await writeFile(join(output,'completed.json'),JSON.stringify(records,null,2));
        console.log(JSON.stringify({id:record.id,bytes:record.bytes,totalMs:record.totalMs}));
      }
      if(mode!=='compile') {
        await progress('dispatch',mode);
        const {runIndirectSkyContinuationSmoke}=await import('./helpers/indirect-sky-continuation-smoke.mjs');
        smoke=await runIndirectSkyContinuationSmoke({device,graph,pipelines,contracts:p.contracts,save,
          reference:referenceStage?{stage:referenceStage,pipeline:pipelines.get(referenceStage.id)}:null,skyReference});
      }
      assert.equal(await device.popErrorScope(),null);scoped=false;
      assert.deepEqual(errors,[]);
      await progress('all','complete');
    } finally {
      try { if(scoped) {
        const error=await device.popErrorScope();
        await save('failed-validation-scope.json',{message:error?.message ?? null,errors});
      } }
      finally {closing=true;device.destroy();await lost;device.removeEventListener('uncapturederror',listener);}
    }
  });
  assert.deepEqual(errors,[], 'Late device errors reject compilation acceptance');
  const report={scope:mode==='composed-reference'?'Actual controlled composed output against canonical hit and alternate phase-factored point-sky references. Not monolithic sky/full camera image, host activation, startup or FPS acceptance.':mode==='hit-reference'?'Actual D3D12 graph and canonical per-hit radiance reference. Controlled samples only; no full-frame sky numeric, frontend activation, image, startup or FPS acceptance.':mode==='smoke'
    ?'Actual D3D12 pipelines and controlled full-graph dispatch smoke. Not canonical numeric equivalence, ordinary image, frontend activation or FPS acceptance.'
    :'Actual D3D12 pipeline creation only. No dispatch, numeric/image correctness, frontend activation or FPS acceptance.',
    passed:true,records,errors,smoke};
  await save('report.json',report);
  return report;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));
