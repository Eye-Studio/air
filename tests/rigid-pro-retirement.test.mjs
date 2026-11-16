import test from 'node:test';
import assert from 'node:assert/strict';
import {createRigidProPass} from '../rhi/rigid-pro-pass.mjs';

async function fixture(){
  const buffers=[],events=[];
  const device={limits:{maxBufferSize:1e6},
    createBindGroupLayout:descriptor=>({descriptor}),createPipelineLayout:descriptor=>({descriptor}),
    createShaderModule:()=>({getCompilationInfo:async()=>({messages:[]})}),
    createRenderPipelineAsync:async()=>({}),createBindGroup:descriptor=>({descriptor}),
    createBuffer(descriptor){const buffer={descriptor,destroyed:0,destroy(){this.destroyed++;events.push(['destroy',buffer]);}};
      buffers.push(buffer);return buffer;},
    queue:{writeBuffer(){events.push(['write']);}},
  };
  const owner=await createRigidProPass(device,{maxDraws:4});
  const mesh={positions:[0,0,0,1,0,0,0,1,0],normals:[0,0,1,0,0,1,0,0,1],
    uvs:[0,0,1,0,0,1],indices:[0,1,2]};
  const borrowed=()=>({destroyed:0,destroy(){this.destroyed++;}});
  const materials=[{view:borrowed(),sampler:borrowed()},{view:borrowed(),sampler:borrowed()}];
  const handles=materials.map(m=>owner.upload(mesh,m.view,m.sampler));
  const geometry=handles.map(h=>owner.shadowGeometry(h));
  const encoder={beginRenderPass(){events.push(['pass']);return {
    setPipeline(){},setBindGroup(){},setViewport(){},setScissorRect(){},
    setVertexBuffer(_slot,buffer){events.push(['vertex',buffer]);},setIndexBuffer(buffer){events.push(['index',buffer]);},
    drawIndexed(count){events.push(['draw',count]);},end(){events.push(['end']);},
  };}};
  const input={frame:new Float32Array(104),viewport:{x:0,y:0,width:8,height:8},
    colorView:{},hitView:{},materialView:{},sceneHitView:{},depthView:{}};
  return {owner,handles,geometry,materials,buffers,events,encoder,input};
}
const assertBorrowedAlive=f=>{
  for(const m of f.materials){assert.equal(m.view.destroyed,0);assert.equal(m.sampler.destroyed,0);}
};

test('retire detaches all public handle access synchronously without destroying or encoding GPU work',async()=>{
  const f=await fixture(),[a,b]=f.handles;
  f.owner.beginFrame();f.owner.encode(f.encoder,a,f.input);
  const count=f.events.length,receipt=f.owner.retire(a);
  assert.ok(Object.isFrozen(receipt));assert.deepEqual(Object.keys(receipt),['release']);
  assert.equal(f.events.length,count);assert.ok(f.buffers.every(buffer=>buffer.destroyed===0));
  for(const operation of [()=>f.owner.encode(f.encoder,a,f.input),()=>f.owner.material(a),
    ()=>f.owner.shadowGeometry(a),()=>f.owner.retire(a)]) assert.throws(operation,/Unknown rigid Pro mesh/);
  assert.equal(f.events.length,count);
  assert.equal(f.owner.material(b).colorMap,f.materials[1].view);
  assert.equal(f.owner.shadowGeometry(b).vertexBuffer,f.geometry[1].vertexBuffer);
  f.owner.encode(f.encoder,b,f.input);
  assert.ok(f.events.some(e=>e[0]==='vertex'&&e[1]===f.geometry[1].vertexBuffer));
  assertBorrowedAlive(f);f.owner.dispose();
});

test('release destroys only detached mesh vertex/index buffers once, never borrowed material or frame buffers',async()=>{
  const f=await fixture(),receipt=f.owner.retire(f.handles[0]);
  f.owner.beginFrame();f.owner.encode(f.encoder,f.handles[1],f.input);
  assert.ok(f.buffers.some(b=>b.descriptor.label==='rigid-pro-frame'));
  receipt.release();receipt.release();
  assert.equal(f.geometry[0].vertexBuffer.destroyed,1);assert.equal(f.geometry[0].indexBuffer.destroyed,1);
  assert.equal(f.geometry[1].vertexBuffer.destroyed,0);assert.equal(f.geometry[1].indexBuffer.destroyed,0);
  for(const buffer of f.buffers.filter(b=>b.descriptor.label==='rigid-pro-frame')) assert.equal(buffer.destroyed,0);
  assertBorrowedAlive(f);
  f.owner.dispose();f.owner.dispose();receipt.release();
  assert.ok(f.buffers.every(b=>b.destroyed===1));assertBorrowedAlive(f);
});

test('pass disposal retains ownership of unreleased retirees and makes later release harmless',async()=>{
  const f=await fixture(),receipt=f.owner.retire(f.handles[0]);
  assert.equal(f.geometry[0].vertexBuffer.destroyed,0);
  f.owner.dispose();
  assert.ok(f.buffers.every(b=>b.destroyed===1));
  receipt.release();receipt.release();f.owner.dispose();
  assert.ok(f.buffers.every(b=>b.destroyed===1));assertBorrowedAlive(f);
  for(const operation of [()=>f.owner.retire(f.handles[1]),()=>f.owner.material(f.handles[1]),
    ()=>f.owner.shadowGeometry(f.handles[1]),()=>f.owner.encode(f.encoder,f.handles[1],f.input),
    ()=>f.owner.beginFrame()]) assert.throws(operation,/disposed/);
});

test('unknown, forged and foreign handles reject; multiple retirees are independently owned',async()=>{
  const f=await fixture(),other=await fixture();
  for(const handle of [null,undefined,{},Object.freeze({kind:'rigid-pro-mesh'}),other.handles[0]])
    assert.throws(()=>f.owner.retire(handle),/Unknown rigid Pro mesh/);
  assert.ok(f.buffers.every(b=>b.destroyed===0));
  const a=f.owner.retire(f.handles[0]),b=f.owner.retire(f.handles[1]);
  a.release();assert.equal(f.geometry[0].vertexBuffer.destroyed,1);assert.equal(f.geometry[1].vertexBuffer.destroyed,0);
  f.owner.dispose();b.release();a.release();
  assert.ok(f.buffers.every(buffer=>buffer.destroyed===1));assertBorrowedAlive(f);
  assert.equal(other.owner.shadowGeometry(other.handles[0]).vertexBuffer.destroyed,0);other.owner.dispose();
});
