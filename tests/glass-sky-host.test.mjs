import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const {manifest,ray} = await loadRayTransport('glass');
const plain = value => JSON.parse(JSON.stringify(value));
const source = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('dry dispatch densely owns exactly the same three legs as the sparse full dispatch',()=>{
  for(const primaryWater of [true,false]) {
    const stages=Array.from(manifest.getGlassTransportStages({primaryWater}));
    for(const stage of stages.filter(s=>s.workgroupsZ)) assert.equal(stage.workgroupsZ,primaryWater?12:3);
  }
  for(let count=0;count<=3;count++) {
    const old=[],dense=[];
    for(let z=0;z<16;z++) {
      if(z<12 && Math.floor(z/4)<count && z%4===0) old.push(Math.floor(z/4));
      if(z<3 && z<count) dense.push(z);
    }
    assert.deepEqual(dense,old);
    assert.equal(new Set(dense).size,dense.length);
  }
});

test('browser URL control is opt-in, diagnostic-only and cannot enable wet graphs',()=>{
  const app=source('env/browser/app.js');
  const expr=app.match(/glassSkyStage:([\s\S]*?),\r?\n\s*worldGeometry:/)[1];
  const run=(search,water=0,force=false)=>vm.runInNewContext(expr,
    {URLSearchParams,location:{search},waterBodies:Array(water),forcePrimaryTransmission:force});
  assert.equal(run('?glassSkyStage=1'),false);
  assert.equal(run('?framePerf=1&glassSkyStage=1'),true);
  assert.equal(run('?framePerf=1&glassSkyStage=1',1),false);
  assert.equal(run('?framePerf=1&glassSkyStage=1',0,true),false);
  assert.equal(run('?framePerf=1&glassSkyStage=0'),false);
  assert.equal(run('?framePerf=1&glassSkyStage=invalid'),false);
});

test('shared opt-in descriptor selection and build agree while default/wet remain identical',()=>{
  for (const primaryWater of [true,false]) {
    const base = manifest.buildGlassTransportWGSL(ray,{primaryWater});
    const off = manifest.buildGlassTransportWGSL(ray,{primaryWater,glassSkyStage:false});
    assert.deepEqual(plain(base),plain(off));
    assert.equal(manifest.getGlassTransportStages({primaryWater}).length,5);
  }
  const params={primaryWater:false,glassSkyStage:true};
  const graph=manifest.buildGlassTransportWGSL(ray,params), stages=manifest.getGlassTransportStages(params);
  assert.equal(graph.manifest.bytesPerPixel,1104);
  assert.equal(stages.length,6);
  assert.deepEqual(Object.keys(graph.files),Array.from(stages,s=>s.file));
  assert.deepEqual(plain(stages[3]),{id:'glassSkyLighting',file:'glass-sky-lighting.wgsl',readonly:false,workgroupsZ:3});
  assert.ok(Object.isFrozen(stages)); assert.ok(stages.every(Object.isFrozen));
  for (const bad of [null,0,1,'true',[],{}]) {
    assert.throws(()=>manifest.getGlassTransportStages({primaryWater:false,glassSkyStage:bad}),/boolean/);
  }
  for (const primaryWater of [true,undefined]) {
    assert.throws(()=>manifest.buildGlassTransportWGSL(ray,{primaryWater,glassSkyStage:true}),/primaryWater=false/);
  }
});

async function host(enabled, glassSolarVisibilityStage = false, primaryWater = false) {
  const modules=[], pipelines=[], buffers=[], dispatches=[];
  const device={limits:{maxStorageBufferBindingSize:128*1024*1024,maxBufferSize:128*1024*1024},
    createBindGroupLayout:d=>d, createPipelineLayout:d=>d, createBindGroup:d=>d,
    createShaderModule(d) {assert.equal(typeof d.code,'string');modules.push(d);return {getCompilationInfo:async()=>({messages:[]})};},
    async createComputePipelineAsync(d) {pipelines.push(d);return d;},
    createBuffer(d) {const data=d.mappedAtCreation?new ArrayBuffer(d.size):null;
      const b={...d,getMappedRange:()=>data,unmap(){},destroy(){this.destroyed=true;}};buffers.push(b);return b;},
  };
  const window={EngineRayPassManifest:manifest,EngineShaderChunks:{webgpuRay:ray}};
  const context={window,console:{info(){}},performance,GPUShaderStage:{COMPUTE:4},GPUBufferUsage:{STORAGE:128,UNIFORM:64},URLSearchParams};
  for(const file of ['engine/render/reflection-demand.js','rhi/glass-transport-plan.js','rhi/webgpu-glass-transport.js','rhi/webgpu-pro-pipelines.js']) {
    vm.runInNewContext(source(file),context);
  }
  const owner=await window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,
    {maxSpheres:32,primaryWater,glassSkyStage:enabled,glassSolarVisibilityStage,worldGeometry:true,lineLighting:false});
  await owner.compilePass('glass');
  const resources=owner.createGlassTransportResources(129,129);
  let current;
  const encoder={beginComputePass(){return {setPipeline:p=>{current=p.label;},setBindGroup(){},
    dispatchWorkgroups(...size){dispatches.push({id:current,size});},end(){}};}};
  resources.encode(encoder,owner.pipelines,{}, {},129,129,0);
  resources.dispose(); await owner.stopCompilation();
  assert.ok(buffers.every(b=>b.destroyed));
  return {modules,pipelines,dispatches};
}

test('real manifest drives matching compiler and resource stage order/depth for default and candidate',async()=>{
  for(const enabled of [false,true]) {
    const data=await host(enabled);
    const stages=Array.from(manifest.getGlassTransportStages({primaryWater:false,glassSkyStage:enabled}));
    const compiled=data.modules.filter(m=>m.label.startsWith('pro-glass'));
    assert.deepEqual(compiled.map(m=>m.label),stages.map(s=>'pro-'+s.id));
    for(let i=0;i<stages.length;i++) {
      const pipeline=data.pipelines.find(p=>p.label==='pro-'+stages[i].id+'-pipeline');
      assert.equal(pipeline.layout.bindGroupLayouts[2].entries[0].buffer.type,stages[i].readonly?'read-only-storage':'storage');
    }
    assert.equal(data.dispatches.length,stages.length*4);
    for(let tile=0;tile<4;tile++) for(let i=0;i<stages.length;i++) {
      const dispatch=data.dispatches[tile*stages.length+i];
      assert.equal(dispatch.id,'pro-'+stages[i].id+'-pipeline');
      assert.equal(dispatch.size[2],stages[i].workgroupsZ??1);
    }
  }
});

test('solar visibility candidate compiles and dispatches the actual shared dry/wet/sky stage matrix',async()=>{
  for(const [primaryWater,glassSkyStage] of [[false,false],[false,true],[true,false]]) {
    const data=await host(glassSkyStage,true,primaryWater);
    const stages=Array.from(manifest.getGlassTransportStages({primaryWater,glassSkyStage,glassSolarVisibilityStage:true}));
    assert.deepEqual(data.modules.filter(m=>m.label.startsWith('pro-glass')).map(m=>m.label),stages.map(s=>'pro-'+s.id));
    assert.equal(data.dispatches.length,stages.length*4);
    for(let tile=0;tile<4;tile++) for(let i=0;i<stages.length;i++) {
      assert.equal(data.dispatches[tile*stages.length+i].id,'pro-'+stages[i].id+'-pipeline');
      assert.equal(data.dispatches[tile*stages.length+i].size[2],stages[i].workgroupsZ??1);
    }
    const pipeline=data.pipelines.find(p=>p.label==='pro-glassSolarVisibility-pipeline');
    assert.equal(pipeline.layout.bindGroupLayouts[2].entries[0].buffer.type,'storage');
  }
});
