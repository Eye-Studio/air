import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createLiquidGeometricSpec} from '../engine/water/geometric-field.mjs';
import {assembleLiquidSparseGeometric} from '../engine/water/liquid-sparse-geometric-source.mjs';
import {createSparseGeometricGpu,packSparseGeometricParameters} from '../rhi/liquid-sparse-geometric-gpu.mjs';

const options=()=>({referenceCapacity:16,tileCapacity:8,nodeCapacity:1024,pitch:.008,tileCells:8,
  geometry:createLiquidGeometricSpec({influenceM:.016})});
function mock(){
  const buffers=[],ops=[],layouts=[],scopes=[];
  const device={
    pushErrorScope(kind){scopes.push(kind);},async popErrorScope(){scopes.pop();return null;},
    createBindGroupLayout(x){layouts.push(x);return x;},createPipelineLayout(x){return x;},
    createShaderModule(x){return x;},async createComputePipelineAsync(x){return {entry:x.compute.entryPoint};},
    createBuffer(x){const memory=new ArrayBuffer(x.size);const b={...x,memory,destroyed:false,
      getMappedRange:()=>memory,unmap(){},destroy(){this.destroyed=true;}};buffers.push(b);return b;},
    createBindGroup(x){return x;},
    queue:{submit(){throw Error('unexpected submit');},writeBuffer(){throw Error('unexpected queue write');}},
  };
  const encoder={copyBufferToBuffer(...args){ops.push({copy:args});},beginComputePass(){
    const record={};ops.push(record);return {setPipeline(p){record.entry=p.entry;},
      setBindGroup(_,g){record.group=g;},dispatchWorkgroups(n){record.groups=n;},end(){}};
  }};
  const input={positions:{size:16,usage:128},plan:{size:(8+8*4+16)*4,usage:128},
    planStatus:{size:16,usage:128},vessel:{size:48,usage:128},count:1,
    planParameters:{referenceCapacity:16,tileCapacity:8,pitch:.008,tileCells:8,supportRadius:Math.fround(.016)}};
  return {device,encoder,buffers,ops,layouts,input,scopes};
}

test('sparse geometry ABI rejects malformed budgets before allocation',()=>{
  const p=options(),words=packSparseGeometricParameters(p,3);
  assert.equal(words.byteLength,48);
  assert.deepEqual([...words.slice(0,4)],[3,16,8,1024]);
  assert.equal(words[10],32+32+4096);
  assert.equal(new Float32Array(words.buffer)[4],Math.fround(.008));
  for(const change of [{nodeCapacity:0},{nodeCapacity:1048577},{maxTotalVisits:0},
    {maxTotalVisits:1000000001},{referenceCapacity:3},{tileCells:17},{pitch:NaN},
    {geometry:{...p.geometry,radiusM:NaN}}]){
    assert.throws(()=>packSparseGeometricParameters({...p,...change},3),RangeError);
  }
});

test('field snapshots GPU bulk count and rejection without an extra storage binding',async()=>{
  const m=mock(),gpu=await createSparseGeometricGpu(m.device,'// source',options());
  const counts={size:16,usage:132};
  const result=gpu.encode(m.encoder,{...m.input,counts});
  assert.deepEqual(m.ops[0].copy,[counts,0,result.uniforms[0],0,4]);
  assert.deepEqual(m.ops[1].copy,[counts,12,result.uniforms[0],44,4]);
  assert.ok(result.uniforms[0].usage&8);
  assert.equal(m.ops[3].entry,'clearSparseGeometricField');
  assert.equal(m.layouts[0].entries.filter(e=>e.buffer.type!=='uniform').length,8);
  result.uniforms.forEach(b=>b.destroy());gpu.destroy();
});

test('dynamic field counts reject malformed endpoints and incompatible render-tags mode',async()=>{
  for(const renderTags of [false,true]){
    const m=mock(),gpu=await createSparseGeometricGpu(m.device,'// source',{...options(),renderTags});
    const before=m.buffers.length;
    const bad=renderTags?[{size:16,usage:132}]:[null,m.input.positions,{size:32,usage:132},{size:16,usage:128},gpu.status];
    for(const counts of bad)assert.throws(()=>gpu.encode(m.encoder,{...m.input,counts}),/counts/);
    assert.equal(m.ops.length,0);assert.equal(m.buffers.length,before);gpu.destroy();
  }
});

test('sparse field assembly preserves one compensated numerical core and excludes old bindings',()=>{
  const core=readFileSync(new URL('../shaders/compute/liquid-geometric-field.wgsl',import.meta.url),'utf8');
  const body=readFileSync(new URL('../shaders/compute/liquid-sparse-geometric.wgsl',import.meta.url),'utf8');
  const source=assembleLiquidSparseGeometric(body,core);
  assert.equal((source.match(/fn geoAccumulate\(/g)??[]).length,1);
  assert.equal((source.match(/fn geoFinish\(/g)??[]).length,1);
  assert.equal((source.match(/@binding\(/g)??[]).length,9);
  assert.ok(!source.includes('geoUniforms'));
  assert.throws(()=>assembleLiquidSparseGeometric('fn geoAccumulate(){}',core),/redefine/);
  assert.throws(()=>assembleLiquidSparseGeometric(body,core+core),/unique/);
  assert.throws(()=>assembleLiquidSparseGeometric(body,core.replace('@binding(6)','@binding(9)')),/binding boundary/);
});

test('raw field encoder snapshots publication and orders all five stages without queue work',async()=>{
  const m=mock(),gpu=await createSparseGeometricGpu(m.device,'// source',options());
  const result=gpu.encode(m.encoder,m.input);
  assert.deepEqual(m.ops.slice(1).map(x=>x.entry),['clearSparseGeometricField','prepareSparseGeometricField',
    'reconstructSparseGeometricField','validateSparseGeometricField','publishSparseGeometricField']);
  assert.equal(m.layouts[0].entries.filter(e=>e.buffer.type!=='uniform').length,8);
  assert.equal(m.ops[0].copy[0],result.field);
  assert.equal(m.ops[0].copy[4],gpu.byteLength);
  assert.equal(result.uniforms.length,1);
  assert.deepEqual(m.ops.slice(1).map(x=>x.groups),[17,1,16,1,17]);
  assert.deepEqual([...new Uint32Array(result.uniforms[0].memory).slice(0,4)],[1,16,8,1024]);
  result.uniforms.forEach(b=>b.destroy());gpu.destroy();gpu.destroy();
  assert.ok(m.buffers.every(b=>b.destroyed));assert.throws(()=>gpu.field,/destroyed/);
});

test('external input bounds and aliases reject before any encode command',async()=>{
  const m=mock(),gpu=await createSparseGeometricGpu(m.device,'// source',options());
  const count=m.buffers.length;
  for(const change of [{positions:null},{vessel:{size:32,usage:128}},
    {planStatus:m.input.positions},{plan:{size:16,usage:128}},
    {positions:gpu.field},{positions:{size:16,usage:4}}]){
    assert.throws(()=>gpu.encode(m.encoder,{...m.input,...change}),RangeError);
  }
  assert.equal(m.ops.length,0);assert.equal(m.buffers.length,count);gpu.destroy();
});

test('large particle allocation binds only active records',async()=>{
  const m=mock(),gpu=await createSparseGeometricGpu(m.device,'// source',options());
  const result=gpu.encode(m.encoder,{...m.input,positions:{size:256*1024*1024,usage:128}});
  for(const op of m.ops.slice(1))assert.equal(op.group.entries[1].resource.size,16);
  result.uniforms.forEach(b=>b.destroy());gpu.destroy();
});

test('mismatched planner capacities and metrics encode no commands',async()=>{
  const m=mock(),gpu=await createSparseGeometricGpu(m.device,'// source',options()),before=m.buffers.length;
  for(const change of [{tileCapacity:16},{referenceCapacity:32},{pitch:.016},{supportRadius:.032},{tileCells:4},{planarFilm:true}]){
    assert.throws(()=>gpu.encode(m.encoder,{...m.input,
      plan:{size:4096,usage:128},planParameters:{...m.input.planParameters,...change}}),/ABI mismatch/);
  }
  assert.throws(()=>gpu.encode(m.encoder,{...m.input,planParameters:undefined}),RangeError);
  assert.equal(m.ops.length,0);assert.equal(m.buffers.length,before);gpu.destroy();
});

test('allocation OOM rejects owner, balances scopes and destroys all buffers',async()=>{
  const m=mock();
  m.device.popErrorScope=async()=>m.scopes.pop()==='out-of-memory'?{message:'allocation OOM'}:null;
  await assert.rejects(createSparseGeometricGpu(m.device,'// source',options()),/allocation OOM/);
  assert.equal(m.scopes.length,0);assert.equal(m.buffers.length,4);
  assert.ok(m.buffers.every(b=>b.destroyed));
});

test('pipeline and validation failures clean all owned allocations',async()=>{
  for(const kind of ['pipeline','scope']){
    const m=mock();
    if(kind==='pipeline')m.device.createComputePipelineAsync=async()=>{throw Error('pipeline failed');};
    else m.device.popErrorScope=async()=>({message:'scope failed'});
    await assert.rejects(createSparseGeometricGpu(m.device,'// source',options()),/failed/);
    assert.ok(m.buffers.every(b=>b.destroyed));
  }
});

test('descriptor and mid-encode failures destroy immutable uniforms',async()=>{
  for(const kind of ['descriptor','encode']){
    const m=mock(),gpu=await createSparseGeometricGpu(m.device,'// source',options()),before=m.buffers.length;
    if(kind==='descriptor')m.device.createBindGroup=()=>{throw Error('descriptor failed');};
    else m.encoder.beginComputePass=()=>{throw Error('encode failed');};
    assert.throws(()=>gpu.encode(m.encoder,m.input),/failed/);
    assert.ok(m.buffers.slice(before).every(b=>b.destroyed));
    assert.equal(m.ops.length,kind==='descriptor'?0:1);gpu.destroy();
  }
});
