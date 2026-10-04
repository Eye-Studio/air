import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import { createIsolatedComponentsGpu, packIsolatedComponentParameters,
  ISOLATED_COMPONENT_BYTES } from '../rhi/liquid-isolated-components-gpu.mjs';

const geometry=createLiquidGeometricSpec();
const options={geometry,pitch:.008,referenceCapacity:128,tileCapacity:32};
function mock({pipelineFailure=false,scopeFailure=false}={}){
  const buffers=[],events=[];
  const device={
    pushErrorScope(){},popErrorScope:async()=>scopeFailure?{message:'allocation failed'}:null,
    createBindGroupLayout:x=>x,createPipelineLayout:x=>x,createShaderModule:x=>x,
    createComputePipelineAsync({compute}){
      if(pipelineFailure)throw Error('pipeline failed');
      return Promise.resolve(compute.entryPoint);
    },
    createBuffer({size,usage}){
      const data=new ArrayBuffer(size);
      const buffer={size,usage,destroyed:0,getMappedRange:()=>data,unmap(){},
        destroy(){this.destroyed++;}};
      buffers.push(buffer);return buffer;
    },createBindGroup:x=>x,
  };
  const encoder={copyBufferToBuffer(){events.push('freeze');},beginComputePass(){
    return {setPipeline:x=>events.push(x),setBindGroup(){},dispatchWorkgroups(){},end(){}};
  }};
  const inputs={positions:{size:16,usage:128},plan:{size:(8+32*4+128)*4,usage:128},
    planStatus:{size:16,usage:128},count:1,
    planParameters:{...options,supportRadius:geometry.influenceM}};
  return {device,buffers,events,encoder,inputs};
}

test('packer uses canonical planner defaults and finite metrics',()=>{
  const words=packIsolatedComponentParameters(options,1);
  const floats=new Float32Array(words.buffer);
  assert.equal(words.byteLength,48);
  assert.equal(floats[7],8);
  assert.ok([...floats.slice(4,8)].every(Number.isFinite));
  assert.deepEqual([...words.slice(9)], [0,0,0]);
  assert.throws(()=>packIsolatedComponentParameters({...options,maxVisits:0},1),/budget/);
  assert.throws(()=>packIsolatedComponentParameters({...options,
    geometry:{...geometry,radiusM:Math.fround(geometry.radiusM*.9)}},1),/mass\/radius/);
});

test('owner freezes publication before ordered passes and caller owns uniforms',async()=>{
  const m=mock(),owner=await createIsolatedComponentsGpu(m.device,'shader',options);
  const result=owner.encode(m.encoder,m.inputs);
  assert.equal(result.publication.size,ISOLATED_COMPONENT_BYTES);
  assert.deepEqual(m.events,['freeze','clearIsolatedComponents','prepareIsolatedComponents',
    'classifyIsolatedComponents','validateIsolatedComponents','publishIsolatedComponents']);
  owner.destroy();owner.destroy();
  assert.ok(m.buffers.slice(0,4).every(b=>b.destroyed===1));
  assert.equal(result.uniforms[0].destroyed,0);
  result.uniforms[0].destroy();
  assert.throws(()=>owner.publication,/destroyed/);
});

test('bad planner ABI and aliased storage fail before allocating uniforms',async()=>{
  const m=mock(),owner=await createIsolatedComponentsGpu(m.device,'shader',options);
  assert.throws(()=>owner.encode(m.encoder,{...m.inputs,
    planParameters:{...m.inputs.planParameters,tileCells:4}}),/ABI/);
  assert.throws(()=>owner.encode(m.encoder,{...m.inputs,planStatus:m.inputs.plan}),/distinct/);
  assert.equal(m.buffers.length,4);
  owner.destroy();
});

test('sync pipeline failure and scoped allocation failure retire all owned buffers',async()=>{
  for(const fail of [{pipelineFailure:true},{scopeFailure:true}]){
    const m=mock(fail);
    await assert.rejects(createIsolatedComponentsGpu(m.device,'shader',options),/failed/);
    assert.ok(m.buffers.every(b=>b.destroyed===1));
  }
});

test('aborted initialization allocates nothing and options cannot mutate live contract',async()=>{
  const aborted=new AbortController();aborted.abort();
  const m=mock();
  await assert.rejects(createIsolatedComponentsGpu(m.device,'shader',{
    ...options,signal:aborted.signal}),{name:'AbortError'});
  assert.equal(m.buffers.length,0);
  const mutable={...options,geometry:{...geometry}},pending=createIsolatedComponentsGpu(m.device,'shader',mutable);
  mutable.geometry.radiusM=0;mutable.tileCells=4;
  const owner=await pending;
  assert.equal(owner.parameters.geometry.radiusM,geometry.radiusM);
  assert.equal(owner.parameters.tileCells,8);
  owner.destroy();
});
