import test from 'node:test';
import assert from 'node:assert/strict';
import { createExposureMeterWGSL, decodeExposureMeter } from '../shaders/webgpu/exposure-meter.mjs';
import { createExposureMeter } from '../rhi/exposure-meter.mjs';

test('meter reduction uses geometric mean and rejects malformed or invalid GPU data', () => {
  const value = new Float32Array(8);
  for(let i=0;i<8;i+=2){value[i]=64*Math.log(.18);value[i+1]=64;}
  assert.ok(Math.abs(decodeExposureMeter(value).luminance-.18)<1e-7);
  assert.equal(decodeExposureMeter(value).samples,256);
  assert.equal(decodeExposureMeter(new Float32Array(8)),null);
  for(const [index,v] of [[0,NaN],[0,Infinity],[0,-600],[1,65],[1,-1],[1,1.5]]){
    const bad=value.slice();bad[index]=v;assert.throws(()=>decodeExposureMeter(bad));
  }
  assert.match(createExposureMeterWGSL(), /@workgroup_size\(8, 8\)/);
  assert.doesNotMatch(createExposureMeterWGSL(), /exposure|uniform/);
  assert.doesNotMatch(createExposureMeterWGSL(),/peaks\[/);
  assert.match(createExposureMeterWGSL({rejectBlackTail:true}),/blackLevel = max\(1.0e-8, peaks\[0\] \* 0.01\)/);
  assert.throws(()=>createExposureMeterWGSL({rejectBlackTail:1}),/policy/);
});

function fakeDevice(input) {
  const events=[], buffers=[], shaderCodes=[]; let finishPipeline, finishMap;
  const value=input??new Float32Array([64*Math.log(.18),64,64*Math.log(.18),64,64*Math.log(.18),64,64*Math.log(.18),64]);
  const device={
    createBindGroupLayout:()=>({}),createPipelineLayout:()=>({}),createShaderModule:options=>{shaderCodes.push(options.code);return {};},
    createComputePipelineAsync:()=>new Promise(resolve=>{finishPipeline=()=>resolve({getBindGroupLayout:()=>({})});}),
    createBuffer:options=>{const b={...options,destroy(){events.push('destroy');},
      mapAsync(){events.push('map');return new Promise(resolve=>{finishMap=resolve;});},
      getMappedRange:()=>value.buffer,unmap(){events.push('unmap');}};buffers.push(b);return b;},
    createBindGroup:()=>{events.push('bind');return {};},
  };
  const encoder=()=>({beginComputePass(){events.push('compute');return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(x,y){assert.equal(x*y,4);},end(){}};},copyBufferToBuffer(){events.push('copy');}});
  return {device,events,buffers,shaderCodes,encoder,pipeline:()=>finishPipeline(),mapped:()=>finishMap()};
}

test('one lazy compile, one readback, submission ownership, low-rate scheduling and disposal', async () => {
  const before={GPUShaderStage:globalThis.GPUShaderStage,GPUBufferUsage:globalThis.GPUBufferUsage,GPUMapMode:globalThis.GPUMapMode};
  Object.assign(globalThis,{GPUShaderStage:{COMPUTE:1},GPUBufferUsage:{STORAGE:1,COPY_SRC:2,COPY_DST:4,MAP_READ:8},GPUMapMode:{READ:1}});
  try{
    const f=fakeDevice();let clock=0;const meter=createExposureMeter(f.device,{now:()=>clock});
    const view={},a=f.encoder(),b=f.encoder();
    assert.equal(meter.encode(a,view,false),false);assert.equal(f.buffers.length,0);
    assert.equal(meter.encode(a,view,true),false);f.pipeline();await Promise.resolve();await Promise.resolve();
    assert.deepEqual(f.shaderCodes,[createExposureMeterWGSL({rejectBlackTail:true,classifyDarkEmpty:true})]);
    assert.equal(meter.encode(a,view,true),true);
    assert.equal(meter.encode(b,view,true),false);
    meter.afterSubmit(b);assert.equal(f.events.includes('map'),false);
    meter.abort(a);assert.equal(meter.encode(b,view,true),true);
    meter.afterSubmit(b);assert.equal(f.events.filter(e=>e==='map').length,1);
    assert.equal(meter.encode(a,view,true),false);
    clock=4000;f.mapped();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(meter.getSnapshot().sequence,1);
    assert.equal(meter.getSnapshot().sampledAt,0);
    assert.equal(meter.getSnapshot().measuredAt,4000);
    clock=4201;assert.equal(meter.encode(a,{},true),true);meter.afterSubmit(a);
    let disposed=false;const retiring=meter.dispose().then(()=>{disposed=true;});
    await Promise.resolve();assert.equal(disposed,false);assert.equal(f.events.includes('destroy'),false);
    f.mapped();await retiring;
    assert.equal(meter.getSnapshot(),null);assert.equal(f.events.filter(e=>e==='destroy').length,2);
    assert.equal(meter.encode(a,view,true),false);
  }finally{Object.assign(globalThis,before);}
});

test('disposing during compilation does not allocate GPU buffers afterwards', async () => {
  const old=globalThis.GPUShaderStage;globalThis.GPUShaderStage={COMPUTE:1};
  try{
    const f=fakeDevice(),meter=createExposureMeter(f.device);
    meter.encode(f.encoder(),{},true);const disposed=meter.dispose();f.pipeline();await disposed;
    assert.equal(f.buffers.length,0);
  }finally{globalThis.GPUShaderStage=old;}
});

test('invalidating an encoded or mapping generation rejects stale exposure without waiting on GPU', async () => {
  const before={GPUShaderStage:globalThis.GPUShaderStage,GPUBufferUsage:globalThis.GPUBufferUsage,GPUMapMode:globalThis.GPUMapMode};
  Object.assign(globalThis,{GPUShaderStage:{COMPUTE:1},GPUBufferUsage:{STORAGE:1,COPY_SRC:2,COPY_DST:4,MAP_READ:8},GPUMapMode:{READ:1}});
  try {
    const f=fakeDevice(),meter=createExposureMeter(f.device,{now:()=>0}),view={};
    meter.encode(f.encoder(),view,true);f.pipeline();await Promise.resolve();await Promise.resolve();
    for (const invalidateBeforeSubmit of [true,false]) {
      const e=f.encoder();assert.equal(meter.encode(e,view,true),true);
      if(invalidateBeforeSubmit)meter.invalidate();
      meter.afterSubmit(e);
      if(!invalidateBeforeSubmit)meter.invalidate();
      f.mapped();await new Promise(resolve=>setImmediate(resolve));
      assert.equal(meter.getSnapshot(),null);
      meter.invalidate();
    }
    const e=f.encoder();assert.equal(meter.encode(e,view,true),true);meter.afterSubmit(e);
    f.mapped();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(meter.getSnapshot().sequence,1);
    meter.invalidate();assert.equal(meter.getSnapshot(),null);
    await meter.dispose();
  } finally {Object.assign(globalThis,before);}
});

test('RHI publishes valid dark-empty readback, ignores invalid data and does not bias mixed quarters',async()=>{
  const before={GPUShaderStage:globalThis.GPUShaderStage,GPUBufferUsage:globalThis.GPUBufferUsage,GPUMapMode:globalThis.GPUMapMode};
  Object.assign(globalThis,{GPUShaderStage:{COMPUTE:1},GPUBufferUsage:{STORAGE:1,COPY_SRC:2,COPY_DST:4,MAP_READ:8},GPUMapMode:{READ:1}});
  try {
    const raw=new Float32Array(8),f=fakeDevice(raw),errors=[];let clock=0;
    const meter=createExposureMeter(f.device,{now:()=>clock,onError:error=>errors.push(error)}),view={};
    meter.encode(f.encoder(),view,true);f.pipeline();await Promise.resolve();await Promise.resolve();
    assert.match(f.shaderCodes[0],/else if \(valid && peaks\[0\] < 1.0e-8\)/);
    async function submit(values) {
      raw.set(values);const encoder=f.encoder();assert.equal(meter.encode(encoder,view,true),true);
      meter.afterSubmit(encoder);f.mapped();await new Promise(resolve=>setImmediate(resolve));clock+=201;
    }
    await submit([-64,0,-64,0,-64,0,-64,0]);
    assert.deepEqual(meter.getSnapshot(),{luminance:1e-4,samples:0,darkSamples:256,darkEmpty:true,sampledAt:0,measuredAt:0,sequence:1});
    await submit([0,0,0,0,0,0,0,0]);
    assert.equal(meter.getSnapshot().sequence,1);assert.equal(meter.getSnapshot().measuredAt,0,'Invalid readback cannot renew freshness');
    assert.equal(meter.getSnapshot().sampledAt,0,'Invalid readback cannot renew sample time');
    await submit([-64,0,0,0,-64,0,0,0]);
    assert.equal(meter.getSnapshot().sequence,1,'Partial-valid dark frame cannot renew freshness');
    await submit([-64,0,64*Math.log(.3),64,-64,0,-64,0]);
    assert.equal(meter.getSnapshot().sequence,2);assert.equal(meter.getSnapshot().darkEmpty,false);
    assert.equal(meter.getSnapshot().darkSamples,192);assert.ok(Math.abs(meter.getSnapshot().luminance-.3)<1e-7);
    meter.invalidate();assert.equal(meter.getSnapshot(),null);
    await submit([-1.5,0,0,0,0,0,0,0]);
    assert.equal(errors.length,1);assert.match(errors[0].message,/marker/);assert.equal(meter.getSnapshot(),null);
    assert.equal(meter.encode(f.encoder(),view,true),false,'Malformed readback follows existing fail-closed owner policy');
    await meter.dispose();assert.equal(f.events.filter(e=>e==='destroy').length,2);
  } finally {Object.assign(globalThis,before);}
});
