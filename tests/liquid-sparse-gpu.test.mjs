import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assembleLiquidSparseSupport } from '../engine/water/liquid-sparse-source.mjs';
import { createLiquidSparseSupportGpu, packLiquidSparseParameters } from '../rhi/liquid-sparse-support-gpu.mjs';

test('sparse parameter ABI validates before allocation and retains exact f32 metrics', () => {
  const p = { count: 3, referenceCapacity: 4096, tileCapacity: 1024, pitch: .008, supportRadius: .016 };
  const words = packLiquidSparseParameters(p);
  assert.equal(words.byteLength, 48);
  assert.deepEqual([...words.slice(0, 4)], [3, 4096, 1024, 0]);
  assert.equal(new Float32Array(words.buffer)[4], Math.fround(.008));
  assert.equal(words[10], 8 + 4096 + 4096);
  for (const change of [{count:8193}, {referenceCapacity:3}, {tileCapacity:2049},
    {pitch:1e-40}, {supportRadius:Infinity}, {tileCells:1}, {sortK:4,sortJ:3}]) {
    assert.throws(() => packLiquidSparseParameters({...p,...change}), RangeError);
  }
});

test('assembly retains unique authoritative directed rounding helpers', () => {
  const surface = readFileSync(new URL('../shaders/compute/liquid-surface.wgsl', import.meta.url), 'utf8');
  const assembled = assembleLiquidSparseSupport('// sparse body', surface);
  assert.equal((assembled.match(/fn surface_outward_sum/g) ?? []).length, 1);
  assert.equal((assembled.match(/fn surface_shift_jam/g) ?? []).length, 1);
  assert.ok(assembled.endsWith('// sparse body'));
  assert.throws(() => assembleLiquidSparseSupport('fn surface_outward_sum() {}', surface), /redefine/);
  assert.throws(() => assembleLiquidSparseSupport('// body', surface + '\n' + surface), /expected one/);
  assert.throws(() => assembleLiquidSparseSupport('// body', ''), /expected one/);
});

function mock() {
  const buffers = [], ops = [], layouts = [];
  const device = {
    pushErrorScope() {}, async popErrorScope() { return null; },
    createBindGroupLayout(x) { layouts.push(x); return x; },
    createPipelineLayout(x) { return x; }, createShaderModule(x) { return x; },
    async createComputePipelineAsync(x) { return {entry:x.compute.entryPoint}; },
    createBuffer(x) {
      const memory = new ArrayBuffer(x.size);
      const b = {...x, destroyed:false, memory, getMappedRange:()=>memory,
        unmap(){}, destroy(){this.destroyed=true;}};
      buffers.push(b); return b;
    },
    createBindGroup(x) { return x; },
    queue: {submit(){throw Error('unexpected submit');}, writeBuffer(){throw Error('unexpected write');}},
  };
  const encoder = {
    copyBufferToBuffer(...a) {ops.push({copy:a});},
    beginComputePass() {
      const record = {}; ops.push(record);
      return {setPipeline(p){record.entry=p.entry;},setBindGroup(_,g){record.group=g;},
        dispatchWorkgroups(x){record.groups=x;},end(){}};
    },
  };
  return {device,encoder,buffers,ops,layouts};
}

test('GPU bulk counts and rejection are sealed into every stage before any pass', async () => {
  const m=mock(),gpu=await createLiquidSparseSupportGpu(m.device,'// source',
    {referenceCapacity:8,tileCapacity:8,pitch:.008,supportRadius:.016});
  const counts={size:16,usage:128|4};
  const result=gpu.encode(m.encoder,{positions:{size:64,usage:128},count:4,counts});
  assert.equal(m.ops.filter(op=>op.copy?.[0]===counts).length,result.uniforms.length*2);
  for(let i=0;i<result.uniforms.length;i++){
    assert.deepEqual(m.ops[i*2].copy,[counts,0,result.uniforms[i],0,4]);
    assert.deepEqual(m.ops[i*2+1].copy,[counts,12,result.uniforms[i],12,4]);
    assert.ok(result.uniforms[i].usage&8);
  }
  assert.equal(m.ops[result.uniforms.length*2+1].entry,'clearSparseSupport');
  assert.equal(m.layouts[0].entries.length,7);
  result.uniforms.forEach(b=>b.destroy());gpu.destroy();
});

test('malformed or aliased dynamic counts fail before commands and allocations', async () => {
  const m=mock(),gpu=await createLiquidSparseSupportGpu(m.device,'// source',
    {referenceCapacity:8,tileCapacity:8,pitch:.008,supportRadius:.016});
  const positions={size:16,usage:128|4},before=m.buffers.length;
  for(const counts of [null,positions,{size:32,usage:132},{size:16,usage:128},gpu.status]){
    assert.throws(()=>gpu.encode(m.encoder,{positions,count:1,counts}),/render counts/);
  }
  assert.equal(m.ops.length,0);assert.equal(m.buffers.length,before);gpu.destroy();
});

test('sparse encoder orders snapshot, bitonic stages and publication without queue work', async () => {
  const m = mock();
  const gpu = await createLiquidSparseSupportGpu(m.device, '// compiled by real GPU fixture',
    {referenceCapacity:8,tileCapacity:8,pitch:.008,supportRadius:.016});
  const result = gpu.encode(m.encoder,{positions:{size:32,usage:128},count:2});
  assert.equal(m.layouts[0].entries.length,7);
  assert.deepEqual(m.layouts[0].entries.map(e=>e.buffer.type),
    ['uniform','read-only-storage','storage','storage','storage','storage','read-only-storage']);
  assert.equal(result.dispatches,11);
  assert.deepEqual(m.ops.slice(1).map(x=>x.entry),['clearSparseSupport','enumerateSparseSupport',
    ...Array(6).fill('sortSparseSupport'),'compactSparseSupport','validateSparseSupport','publishSparseSupport']);
  assert.deepEqual(result.uniforms.slice(2,8).map(b=>[...new Uint32Array(b.memory).slice(8,10)]),
    [[2,1],[4,2],[4,1],[8,4],[8,2],[8,1]]);
  assert.equal(new Set(result.uniforms).size,11);
  result.uniforms.forEach(b=>b.destroy());
  gpu.destroy(); gpu.destroy();
  assert.ok(m.buffers.every(b=>b.destroyed));
  assert.throws(()=>gpu.encode(m.encoder,{count:0}),/destroyed/);
});

test('malformed sparse endpoints encode no commands or uniforms', async () => {
  const m=mock(), gpu=await createLiquidSparseSupportGpu(m.device,'// source',
    {referenceCapacity:8,tileCapacity:8,pitch:.008,supportRadius:.016});
  const before=m.buffers.length;
  for(const positions of [null,{size:16,usage:128},gpu.plan,{size:32,usage:4}]) {
    assert.throws(()=>gpu.encode(m.encoder,{positions,count:2}),RangeError);
  }
  assert.equal(m.ops.length,0); assert.equal(m.buffers.length,before); gpu.destroy();
});

test('large external particle allocations bind only the validated active range', async () => {
  const m=mock(),gpu=await createLiquidSparseSupportGpu(m.device,'// source',
    {referenceCapacity:8,tileCapacity:8,pitch:.008,supportRadius:.016});
  const result=gpu.encode(m.encoder,{positions:{size:256*1024*1024,usage:128},count:1});
  for(const op of m.ops.slice(1)) assert.equal(op.group.entries[1].resource.size,16);
  result.uniforms.forEach(b=>b.destroy());gpu.destroy();
});

test('failed pipeline and validation scope destroy all partial storage allocations', async () => {
  for(const kind of ['pipeline','scope']) {
    const m=mock();
    if(kind==='pipeline') m.device.createComputePipelineAsync=async()=>{throw Error('pipeline failed');};
    else m.device.popErrorScope=async()=>({message:'scope failed'});
    await assert.rejects(createLiquidSparseSupportGpu(m.device,'// source',
      {referenceCapacity:8,tileCapacity:8,pitch:.008,supportRadius:.016}),/failed/);
    assert.ok(m.buffers.every(b=>b.destroyed));
  }
});

test('partial descriptor and mid-encode failure release uniforms; caller discards encoder', async () => {
  for(const kind of ['descriptor','encode']) {
    const m=mock(),gpu=await createLiquidSparseSupportGpu(m.device,'// source',
      {referenceCapacity:8,tileCapacity:8,pitch:.008,supportRadius:.016});
    const storageCount=m.buffers.length;
    if(kind==='descriptor') {
      let created=0;
      const original=m.device.createBindGroup;
      m.device.createBindGroup=x=>{if(++created===2) throw Error('descriptor failed');return original(x);};
    } else m.encoder.beginComputePass=()=>{throw Error('encode failed');};
    assert.throws(()=>gpu.encode(m.encoder,{positions:{size:16,usage:128},count:1}),/failed/);
    assert.ok(m.buffers.slice(storageCount).every(b=>b.destroyed));
    assert.equal(m.ops.length,kind==='descriptor'?0:1);
    gpu.destroy(); assert.ok(m.buffers.every(b=>b.destroyed));
  }
});
