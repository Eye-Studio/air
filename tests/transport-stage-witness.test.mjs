import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const h=await loadRayTransport('specular');
const stages=h.manifest.SPECULAR_TRANSPORT_STAGES;
const pipelines=Object.fromEntries(stages.map(s=>[s.id,s.id]));
function setup({diagnosticCopySource,profile=false}={}){
  const buffers=[],groups=[];
  const context={window:{},URLSearchParams,GPUBufferUsage:{STORAGE:128,UNIFORM:64,COPY_SRC:4},
    location:{search:profile?'?framePerf=1&gpuPassPerf=1&gpuStagePerf=witness':''}};
  vm.createContext(context);
  for(const file of ['glass-transport-plan.js','webgpu-glass-transport.js']){
    vm.runInContext(readFileSync(new URL('../rhi/'+file,import.meta.url),'utf8'),context);
  }
  const device={limits:{},createBuffer(descriptor){
    const bytes=new ArrayBuffer(descriptor.mappedAtCreation?descriptor.size:0);
    const buffer={descriptor,bytes,destroyed:0,getMappedRange(){return bytes;},unmap(){},destroy(){this.destroyed++;}};
    buffers.push(buffer);return buffer;
  },createBindGroup(descriptor){groups.push(descriptor);return descriptor;}};
  const options={device,layouts:{read:'read',write:'write'},recordStride:384,targetWidth:788,targetHeight:559,
    stages,label:'witness'};
  if(diagnosticCopySource!==undefined)options.diagnosticCopySource=diagnosticCopySource;
  return {buffers,groups,device,options,context,create:overrides=>context.window.EngineWebGPUGlassTransport.createWebGPUTransport({...options,...overrides})};
}
function encoder(){
  const events=[],dispatches=[];let open=false,current=null;
  return {events,dispatches,get open(){return open;},beginComputePass({label}){
    assert.equal(open,false);open=true;events.push(['begin',label]);let offset;
    return {setPipeline(p){current=p;events.push(['pipeline',p]);},
      setBindGroup(index,group,dynamic){if(index===2)offset=dynamic[0];events.push(['group',index,group,dynamic?.[0]]);},
      dispatchWorkgroups(...size){dispatches.push({pipeline:current,size,offset});events.push(['dispatch',current]);},
      end(){assert.equal(open,true);open=false;events.push(['end',current]);}};
  },copyBufferToBuffer(source,offset,destination,dstOffset,size){
    assert.equal(open,false,'copy must be outside compute pass');events.push(['copy',source,offset,destination,dstOffset,size]);
  }};
}

test('actual stages: Lighting ended -> exact witness copy -> Solar starts, tile-major and no record0 reservation',()=>{
  const s=setup({diagnosticCopySource:true}),transport=s.create(),e=encoder(),seen=[],destination={borrowed:true};
  transport.encode(e,pipelines,{}, {},788,559,0,{afterStage(meta){
    assert.equal(e.open,false);assert.equal(e.events.at(-1)[0],'end');assert.ok(Object.isFrozen(meta));seen.push(meta);
    const {tile}=meta;
    if(meta.stageId==='specularLighting'&&346>=tile.x&&346<tile.x+tile.width&&202>=tile.y&&202<tile.y+tile.height){
      const index=(202-tile.y)*tile.width+346-tile.x;
      assert.equal(index,51802);e.copyBufferToBuffer(meta.scratch,index*meta.recordStride,destination,0,384);
    }
  }});
  assert.equal(seen.length,seen[0].plan.tiles.length*stages.length);
  for(let i=0;i<seen.length;i++){
    const meta=seen[i];assert.equal(meta.stageId,stages[i%stages.length].id);
    assert.equal(meta.tileIndex,Math.floor(i/stages.length));assert.equal(meta.recordStride,384);
    assert.equal(meta.scratch,s.buffers[0]);assert.equal(meta.parameters,seen[0].parameters);
    const u=new DataView(meta.parameters.bytes),at=meta.tile.dynamicOffset;
    assert.deepEqual([0,1,2,3].map(k=>u.getUint32(at+k*4,true)),[meta.tile.x,meta.tile.y,meta.tile.width,meta.tile.height]);
    assert.equal(e.dispatches[i].offset,at);
    assert.deepEqual(e.dispatches[i].size,[meta.tile.workgroupsX,meta.tile.workgroupsY,stages[i%stages.length].workgroupsZ??1]);
  }
  const copy=e.events.findIndex(v=>v[0]==='copy');
  assert.equal(e.events[copy-1][0],'end');assert.equal(e.events[copy-1][1],'specularLighting');
  assert.equal(e.events[copy+1][0],'begin');assert.equal(e.events[copy+2][1],'specularSolarLighting');
  assert.equal(e.events[copy][2],19891968);assert.equal(e.events[copy][5],384);
  assert.equal(seen[0].tile.x,0);assert.equal(seen[0].tile.y,0); // record index 0 really starts at byte0.
  assert.equal(s.buffers[0].descriptor.usage,132);transport.dispose();
});

test('default grouped topology/flags unchanged; COPY_SRC alone does not split',()=>{
  const normal=setup(),diagnostic=setup({diagnosticCopySource:true}),a=normal.create(),b=diagnostic.create(),ea=encoder(),eb=encoder();
  a.encode(ea,pipelines,'scene','effects',257,129,0);b.encode(eb,pipelines,'scene','effects',257,129,0);
  assert.equal(normal.buffers[0].descriptor.usage,128);assert.equal(diagnostic.buffers[0].descriptor.usage,132);
  assert.deepEqual(ea.dispatches,eb.dispatches);assert.equal(ea.events.filter(e=>e[0]==='begin').length,1);
  assert.equal(eb.events.filter(e=>e[0]==='begin').length,1);assert.equal(normal.buffers.length,diagnostic.buffers.length);
  assert.equal(normal.groups.length,diagnostic.groups.length);a.dispose();b.dispose();
});

test('partial views/stereo slots use real plans and distinct immutable parameter buffers',()=>{
  const s=setup({diagnosticCopySource:true}),transport=s.create(),seen=[];
  for(const slot of [0,1])transport.encode(encoder(),pipelines,'scene'+slot,'effects'+slot,257,129,slot,{afterStage:m=>{seen.push(m);}});
  const first=seen[0],second=seen[seen.length/2];assert.notEqual(first.parameters,second.parameters);assert.equal(first.scratch,second.scratch);
  assert.deepEqual(Array.from(first.plan.tiles,t=>[t.x,t.y,t.width,t.height]),[[0,0,256,129],[256,0,1,129]]);
  for(const meta of seen)assert.equal(meta.tile,meta.plan.tiles[meta.tileIndex]);
  transport.encode(encoder(),pipelines,{}, {},200,100,0,{afterStage:()=>{}});
  assert.equal(first.parameters.destroyed,0,'old view parameters survive until next submitted-frame boundary');
  transport.beginFrame();assert.equal(first.parameters.destroyed,1);assert.equal(second.parameters.destroyed,0);transport.dispose();
});

test('invalid flag/observer/mixed indirect rejected before encoding or descriptor allocation',()=>{
  for(const value of [null,0,1,'true',{}]){
    const s=setup();assert.throws(()=>s.create({diagnosticCopySource:value}),/boolean/);assert.equal(s.buffers.length,0);
  }
  for(const enabled of [false,true]){
    const s=setup({diagnosticCopySource:enabled}),t=s.create(),e=encoder();
    for(const value of enabled?[null,1,{}]:[null,1,{},()=>{}]){
      assert.throws(()=>t.encode(e,pipelines,{}, {},257,129,0,{afterStage:value}),/afterStage/);
      assert.equal(e.events.length,0);assert.equal(s.buffers.length,1);
    }
    if(enabled){let invoked=false;assert.throws(()=>t.encode(e,pipelines,{}, {},257,129,0,
      {afterStage:()=>{},prepareIndirect:()=>{invoked=true;}}),/cannot mix/);assert.equal(invoked,false);}
    t.dispose();
  }
});

test('observer throw closes pass, stops before next stage, and never destroys borrowed resources',()=>{
  const s=setup({diagnosticCopySource:true}),t=s.create(),e=encoder(),failure=Error('observer');
  const borrowed={destroy(){assert.fail('borrowed cleanup');}};
  assert.throws(()=>t.encode(e,pipelines,borrowed,borrowed,257,129,0,{afterStage(m){if(m.stageId==='specularLighting')throw failure;}}),error=>error===failure);
  assert.equal(e.open,false);assert.equal(e.dispatches.at(-1).pipeline,'specularLighting');
  assert.ok(!e.dispatches.some(d=>d.pipeline==='specularSolarLighting'));assert.ok(s.buffers.every(b=>b.destroyed===0));
  const fresh=encoder();t.encode(fresh,pipelines,borrowed,borrowed,257,129,0);assert.equal(fresh.open,false);
  t.dispose();t.dispose();assert.ok(s.buffers.every(b=>b.destroyed===1));
  assert.throws(()=>t.encode(encoder(),pipelines,borrowed,borrowed,257,129,0,{afterStage:()=>{assert.fail('late callback');}}),/disposed/);
});

test('async/thenable observers rejected synchronously and rejections observed; profiling never double-ends',async()=>{
  for(const callback of [()=>Promise.reject(0),async()=>{},()=>({then(resolve,reject){reject(Error('thenable'));}})]){
    const s=setup({diagnosticCopySource:true,profile:true}),t=s.create(),e=encoder();
    assert.throws(()=>t.encode(e,pipelines,{}, {},257,129,0,{afterStage:callback}),/synchronous/);
    assert.equal(e.open,false);assert.equal(e.dispatches.length,1);assert.equal(e.events.filter(x=>x[0]==='end').length,1);
    await Promise.resolve();await Promise.resolve();t.dispose();
  }
});
