import test from 'node:test';
import assert from 'node:assert/strict';
import {createRigidProPass} from '../rhi/rigid-pro-pass.mjs';

async function fixture(options={}){
  const events=[];
  const device={limits:{maxBufferSize:1e6},
    createBindGroupLayout:d=>({d}),createPipelineLayout:d=>({d}),
    createShaderModule:d=>({getCompilationInfo:async()=>({messages:[]})}),
    createRenderPipelineAsync:async d=>({d}),
    createBuffer:d=>{events.push(['buffer']);return {destroy(){}};},
    createBindGroup:d=>{events.push(['group']);return {d};},
    queue:{writeBuffer(){events.push(['write']);}},
  };
  const encoder={beginRenderPass(d){events.push(['pass',d]);return {
    setPipeline(){},setBindGroup(){},setViewport(){},setScissorRect(){},setVertexBuffer(){},setIndexBuffer(){},
    drawIndexed(...args){events.push(['draw',...args]);},end(){events.push(['end']);},
  };}};
  const owner=await createRigidProPass(device,{maxDraws:1,...options});
  const mesh=owner.upload({positions:[0,0,0,1,0,0,0,1,0],normals:[0,0,1,0,0,1,0,0,1],
    uvs:[0,0,1,0,0,1],indices:[0,1,2,0,1,2,0,1,2,0,1,2]}, {}, {});
  events.length=0;
  const input={frame:new Float32Array(104),viewport:{x:0,y:0,width:8,height:6},
    colorView:{},hitView:{},materialView:{},sceneHitView:{},depthView:{}};
  return {owner,encoder,mesh,input,events};
}

test('omitted ranges retain original full-mesh draw',async()=>{
  const f=await fixture();try{
    f.owner.beginFrame();f.owner.encode(f.encoder,f.mesh,f.input);
    assert.deepEqual(f.events.filter(e=>e[0]==='draw'),[['draw',12]]);
    assert.equal(f.events.filter(e=>e[0]==='pass').length,1);
  }finally{f.owner.dispose();}
});

test('ranges share one slot, uniform write, bindings and render pass',async()=>{
  const f=await fixture();try{
    f.owner.beginFrame();const ranges=[{firstIndex:0,indexCount:3},{firstIndex:6,indexCount:6}];
    f.owner.encode(f.encoder,f.mesh,{...f.input,indexRanges:ranges});
    assert.deepEqual(f.events.filter(e=>e[0]==='draw'),[['draw',3,1,0,0,0],['draw',6,1,6,0,0]]);
    for(const name of ['buffer','write','group','pass','end'])assert.equal(f.events.filter(e=>e[0]===name).length,1);
    assert.deepEqual(ranges,[{firstIndex:0,indexCount:3},{firstIndex:6,indexCount:6}]);
    assert.throws(()=>f.owner.encode(f.encoder,f.mesh,f.input),/budget/);
  }finally{f.owner.dispose();}
});

test('empty ranges bypass frame/resource validation and consume no slot',async()=>{
  const f=await fixture();try{
    f.owner.encode(null,f.mesh,{indexRanges:[]});assert.deepEqual(f.events,[]);
    f.owner.beginFrame();f.owner.encode(null,f.mesh,{indexRanges:[]});assert.deepEqual(f.events,[]);
    f.owner.encode(f.encoder,f.mesh,f.input);
    const before=f.events.length;f.owner.encode(null,f.mesh,{indexRanges:[]});assert.equal(f.events.length,before);
  }finally{f.owner.dispose();}
});

test('every malformed range rejects before any GPU side effects or slot consumption',async()=>{
  const bad=[null,{},new Uint32Array(0),Array(257).fill({firstIndex:0,indexCount:3}),
    [{firstIndex:0,indexCount:0}],[{firstIndex:-3,indexCount:3}],[{firstIndex:1,indexCount:3}],
    [{firstIndex:0,indexCount:4}],[{firstIndex:0,indexCount:15}],
    [{firstIndex:Number.MAX_SAFE_INTEGER+1,indexCount:3}],
    [{firstIndex:0,indexCount:NaN}],[undefined],
    [{firstIndex:0,indexCount:6},{firstIndex:3,indexCount:3}],
    [{firstIndex:6,indexCount:3},{firstIndex:0,indexCount:3}],
    [{firstIndex:0,indexCount:3},{firstIndex:12,indexCount:3}]];
  for(const indexRanges of bad){
    const f=await fixture();try{
      f.owner.beginFrame();assert.throws(()=>f.owner.encode(f.encoder,f.mesh,{...f.input,indexRanges}),/index ranges/);
      assert.deepEqual(f.events,[]);f.owner.encode(f.encoder,f.mesh,f.input);
    }finally{f.owner.dispose();}
  }
});

test('range scalars are snapshotted before resource callbacks can mutate caller records',async()=>{
  const f=await fixture();try{
    f.owner.beginFrame();const range={firstIndex:3,indexCount:3};
    const input={...f.input,indexRanges:[range]};
    const frame=f.input.frame;
    frame.every=()=>{range.firstIndex=999;return true;};
    f.owner.encode(f.encoder,f.mesh,input);
    assert.deepEqual(f.events.filter(e=>e[0]==='draw'),[['draw',3,1,3,0,0]]);
  }finally{f.owner.dispose();}
});
