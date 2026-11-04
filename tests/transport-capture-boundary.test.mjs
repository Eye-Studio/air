import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function fixture(captureReadback) {
  const allocations=[], calls=[],window={}, context={window,URLSearchParams,GPUBufferUsage:{STORAGE:128,UNIFORM:64,COPY_SRC:4}};
  for(const file of ['glass-transport-plan.js','webgpu-glass-transport.js'])vm.runInNewContext(readFileSync('rhi/'+file,'utf8'),context);
  const device={limits:{},createBuffer(d){allocations.push(d);return {...d,getMappedRange:()=>new ArrayBuffer(d.size),unmap(){},destroy(){}}},createBindGroup:d=>d};
  let open=false;
  const encoder={beginComputePass(){assert.equal(open,false);open=true;calls.push('begin');return{
    setPipeline(p){calls.push(p.id)},setBindGroup(){},dispatchWorkgroups(){calls.push('dispatch')},end(){open=false;calls.push('end')},};}};
  const stages=[{id:'prepare'},{id:'compose',readonly:true,workgroupsZ:2}];
  const owner=window.EngineWebGPUGlassTransport.createWebGPUTransport({device,layouts:{write:{},read:{}},recordStride:32,
    targetWidth:257,targetHeight:129,stages,label:'specular',captureReadback});
  return {owner,allocations,calls,encoder,isOpen:()=>open,pipelines:{prepare:{id:'prepare'},compose:{id:'compose'}}};
}

test('capture boundary encloses the unchanged full tile-major transport and exact parameter handles',()=>{
  const h=fixture(true), boundaries=[];
  h.owner.encode(h.encoder,h.pipelines,{}, {},257,129,0,{captureBoundary(phase,info){
    assert.equal(h.isOpen(),false);h.calls.push(phase);boundaries.push(info);
    assert.equal(info.resources[0].buffer.usage,132);assert.equal(info.resources[1].buffer.usage,68);
    assert.equal(info.resources[1].size,info.plan.parameterBytes);
    assert.equal(info.passGrouping,'grouped');
  }});
  assert.equal(boundaries.length,2);assert.equal(boundaries[0],boundaries[1]);
  assert.equal(h.calls[0],'before');assert.equal(h.calls.at(-1),'after');
  assert.equal(h.calls.filter(c=>c==='begin').length,1);assert.equal(h.calls.filter(c=>c==='end').length,1);
  assert.equal(h.calls.filter(c=>c==='dispatch').length,boundaries[0].plan.tiles.length*2);
  assert.deepEqual(Array.from(boundaries[0].schedule,s=>s.depth),[1,2]);
  h.owner.dispose();
});

test('normal transport retains usages and rejects an ungranted or indirect capture before callbacks',()=>{
  const h=fixture(false);h.owner.encode(h.encoder,h.pipelines,{}, {},257,129,0);
  assert.deepEqual(h.allocations.map(d=>d.usage),[128,64]);
  assert.throws(()=>h.owner.encode(h.encoder,h.pipelines,{}, {},257,129,0,{captureBoundary(){}}),/capability/);
  const enabled=fixture(true);let prepared=false;
  assert.throws(()=>enabled.owner.encode(enabled.encoder,enabled.pipelines,{}, {},257,129,0,
    {captureBoundary(){},prepareIndirect(){prepared=true}}),/Indirect/);
  assert.equal(prepared,false);h.owner.dispose();enabled.owner.dispose();
});
