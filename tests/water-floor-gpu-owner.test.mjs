import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidFloorBoundaryGpu } from '../rhi/liquid-floor-boundary-gpu.mjs';

function mock() {
  const buffers = [], dispatches = [];
  const device = {
    pushErrorScope() {}, popErrorScope: async () => null,
    createBindGroupLayout: x => x, createPipelineLayout: x => x,
    createShaderModule: x => x, createComputePipelineAsync: async x => x,
    createBindGroup: x => x,
    createBuffer(x) {
      const bytes = new ArrayBuffer(x.size);
      const b = { ...x, destroyed: false, getMappedRange: () => bytes, unmap() {},
        destroy() { this.destroyed = true; } };
      buffers.push(b); return b;
    },
  };
  const encoder = { beginComputePass() {
    let pipeline, group;
    return { setPipeline: p => {pipeline=p;}, setBindGroup: (_, g) => {group=g;},
      dispatchWorkgroups: n => dispatches.push({pipeline,group,n}), end() {} };
  } };
  return { device, encoder, buffers, dispatches };
}

test('floor owner captures caller configuration and serial stages, uniforms are caller retired', async () => {
  const m = mock(), options = { fluidCapacity: 2, spacing: .008, floorY: -.01, anchorXZ: [.01,.02] };
  const owner = await createLiquidFloorBoundaryGpu(m.device, 'placeholder', options);
  options.fluidCapacity = 1; options.anchorXZ[0] = 3;
  const frame = owner.encode(m.encoder, {size:32,usage:128}, 2);
  const f = new Float32Array(frame.uniforms[0].getMappedRange());
  assert.equal(f[6], Math.fround(.01));
  assert.equal(m.dispatches.length, 5);
  assert.deepEqual(m.dispatches.map(d=>d.pipeline.compute.entryPoint),
    ['clearFloor','enumerateFloor','linkFloor','selectFloor','publishFloor']);
  assert.ok(m.dispatches.every(d=>d.n<=65535));
  assert.ok(m.dispatches.every(d=>d.group.entries.length===9));
  assert.throws(()=>owner.encode(m.encoder, owner.positions, 1), /positions buffer/);
  owner.destroy(); owner.destroy();
  assert.ok(m.buffers.slice(0,7).every(b=>b.destroyed));
  assert.equal(frame.uniforms[0].destroyed, false);
  assert.throws(()=>owner.encode(m.encoder, {size:32,usage:128}, 1), /destroyed/);
  frame.uniforms[0].destroy();
});

test('floor owner validation precedes uniform allocation and supports explicit metrics only', async () => {
  const m = mock(), options = {fluidCapacity:512,spacing:.008,floorY:0};
  const owner = await createLiquidFloorBoundaryGpu(m.device, 'placeholder', options);
  const input = {size:512*16,usage:128};
  const before = m.buffers.length;
  for (const extra of [{sampleCapacity:2},{hashCapacity:128},{maxChain:2},{fluidCapacity:1}])
    assert.throws(()=>owner.encode(m.encoder,input,1,extra), /immutable/);
  assert.equal(m.buffers.length,before);
  const frame=owner.encode(m.encoder,input,1,{floorY:-.1,anchorXZ:[.02,.03]});
  const f=new Float32Array(frame.uniforms[0].getMappedRange());
  assert.equal(f[5],Math.fround(-.1)); assert.equal(f[7],Math.fround(.03));
  frame.uniforms[0].destroy(); owner.destroy();
});

test('floor shader compiler errors retain source coordinates and allocate no buffers', async () => {
  const m=mock();
  m.device.createShaderModule=()=>({getCompilationInfo:async()=>({messages:[
    {type:'error',lineNum:173,linePos:7,message:'reserved keyword'},
  ]})});
  await assert.rejects(()=>createLiquidFloorBoundaryGpu(m.device,'invalid',
    {fluidCapacity:1,spacing:.008,floorY:0}),/173:7: reserved keyword/);
  assert.equal(m.buffers.length,0);
});
