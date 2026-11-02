import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpecularReconstructionPass } from '../rhi/specular-reconstruction-pass.mjs';
import { packSpecularReconstructionParams } from '../shaders/webgpu/specular-reconstruction.mjs';

function fixture() {
  const buffers = [], groups = [], fences = [], dispatches = [], layouts = [];
  const hooks = {};
  const device = {
    queue: {
      writeBuffer(buffer, offset, bytes) {
        hooks.write?.(); buffer.bytes = bytes.slice(); assert.equal(offset, 0);
      },
      onSubmittedWorkDone() {
        hooks.fence?.();
        return new Promise((resolve, reject) => fences.push({ resolve, reject }));
      },
    },
    createShaderModule(desc) {
      assert.match(desc.code, /fn reconstructSpecular/);
      return { getCompilationInfo: async () => ({ messages: hooks.diagnostics ?? [] }) };
    },
    createBindGroupLayout(desc) { layouts.push(desc); return desc; },
    createPipelineLayout: desc => desc,
    async createComputePipelineAsync(desc) { hooks.pipeline?.(); return desc; },
    createBuffer(desc) {
      hooks.allocate?.();
      const buffer = { desc, destroyed: 0, destroy() { this.destroyed++; } };
      buffers.push(buffer); return buffer;
    },
    createBindGroup(desc) { hooks.group?.(); groups.push(desc); return desc; },
  };
  const encoder = { beginComputePass() {
    hooks.begin?.();
    return {
      setPipeline() {}, setBindGroup() { hooks.bind?.(); },
      dispatchWorkgroups(...args) { hooks.dispatch?.(); dispatches.push(args); },
      end() { hooks.end?.(); },
    };
  } };
  const texture = () => ({ views: 0, createView() { this.views++; return { texture: this }; } });
  const opts = { viewOrigin: [3, 5], viewSize: [17, 9], nonce: 42,
    inputs: Object.fromEntries(['coarseRadiance', 'primaryHit', 'primaryColor', 'primaryMaterial',
      'sampleCompletion', 'cellAdmission'].map(key => [key, texture()])),
    outputs: { reconstructed: texture(), repairRequired: texture() } };
  return { device, encoder, opts, buffers, groups, fences, dispatches, layouts, hooks };
}

test('explicit async pipeline, ABI layout, views and immutable per-encode uniforms', async () => {
  const f = fixture(), pass = await createSpecularReconstructionPass({ device: f.device });
  pass.encode(f.encoder, { ...f.opts, thresholds: { normalCosine: .9, absoluteDepth: 2 } });
  f.opts.nonce = 99;
  pass.encode(f.encoder, f.opts);
  assert.equal(f.buffers.length, 2);
  assert.deepEqual(f.buffers[0].desc, { label: 'specular-reconstruction', size: 64, usage: 72 });
  assert.deepEqual(f.buffers[0].bytes, packSpecularReconstructionParams({
    origin: [3, 5], size: [17, 9], nonce: 42, normalCosine: .9, absoluteDepth: 2,
  }));
  assert.equal(new DataView(f.buffers[1].bytes.buffer).getUint32(48, true), 99);
  assert.deepEqual(f.dispatches, [[3, 2, 1], [3, 2, 1]]);
  const entries = f.layouts[0].entries;
  assert.equal(entries.length, 9);
  assert.ok(entries.every(e => e.visibility === 4));
  assert.deepEqual(entries.slice(1, 7).map(e => e.texture.sampleType),
    ['unfilterable-float', 'unfilterable-float', 'unfilterable-float', 'unfilterable-float', 'uint', 'uint']);
  assert.equal(entries[7].storageTexture.format, 'rgba32float');
  assert.equal(entries[8].storageTexture.format, 'r32uint');
  assert.equal(f.opts.inputs.coarseRadiance.views, 2);
  const disposed = pass.dispose(); await Promise.resolve();
  f.fences[0].resolve(); await disposed;
});

test('retirement captures only earlier snapshots, overlapping fences destroy once', async () => {
  const f = fixture(), pass = await createSpecularReconstructionPass({ device: f.device });
  pass.encode(f.encoder, f.opts);
  const first = pass.retireSubmitted();
  pass.encode(f.encoder, f.opts);
  const second = pass.retireSubmitted();
  pass.encode(f.encoder, f.opts);
  f.fences[1].resolve(); await second;
  assert.deepEqual(f.buffers.map(b => b.destroyed), [1, 1, 0]);
  f.fences[0].resolve(); await first;
  assert.deepEqual(f.buffers.map(b => b.destroyed), [1, 1, 0]);
  const disposal = pass.dispose();
  assert.equal(pass.dispose(), disposal);
  assert.equal(pass.retireSubmitted(), disposal);
  assert.throws(() => pass.encode(f.encoder, f.opts), /disposed/);
  await Promise.resolve();
  assert.equal(f.buffers[2].destroyed, 0);
  f.fences[2].resolve(); await disposal;
  assert.deepEqual(f.buffers.map(b => b.destroyed), [1, 1, 1]);
});

test('validation fails before allocation for missing resources, aliases, nonce, rectangle and threshold names', async () => {
  const f = fixture(), pass = await createSpecularReconstructionPass({ device: f.device });
  const invalid = [
    { nonce: 0 }, { viewOrigin: undefined }, { viewSize: [0, 1] }, { viewOrigin: [65535, 0] },
    { inputs: {} }, { outputs: {} }, { thresholds: { nonce: 8 } },
    { thresholds: { roughnessTolerance: NaN } }, { thresholds: { [Symbol('x')]: 1 } },
    { outputs: { reconstructed: f.opts.inputs.primaryHit, repairRequired: f.opts.outputs.repairRequired } },
    { outputs: { reconstructed: f.opts.outputs.reconstructed, repairRequired: f.opts.outputs.reconstructed } },
  ];
  for (const changes of invalid) assert.throws(() => pass.encode(f.encoder, { ...f.opts, ...changes }));
  for (const key of Object.keys(f.opts.inputs)) {
    assert.throws(() => pass.encode(f.encoder, { ...f.opts, inputs: { ...f.opts.inputs, [key]: null } }));
  }
  assert.equal(f.buffers.length, 0);
});

test('pre-command errors clean up, command errors retain snapshots and end pass', async () => {
  for (const stage of ['write', 'group', 'begin', 'bind', 'dispatch', 'end']) {
    const f = fixture(), pass = await createSpecularReconstructionPass({ device: f.device });
    let ended = 0;
    f.hooks.end = () => { ended++; if (stage === 'end') throw Error(stage); };
    if (stage !== 'end') f.hooks[stage] = () => { throw Error(stage); };
    assert.throws(() => pass.encode(f.encoder, f.opts), new RegExp(stage));
    const referenced = ['bind', 'dispatch', 'end'].includes(stage);
    assert.equal(f.buffers[0].destroyed, referenced ? 0 : 1);
    assert.equal(ended, referenced ? 1 : 0);
    const retirement = pass.retireSubmitted(); f.fences[0].resolve(); await retirement;
    assert.equal(f.buffers[0].destroyed, 1);
  }
});

test('reject reentry during encode and keep retirement capture safe under queue reentry', async () => {
  const f = fixture(), pass = await createSpecularReconstructionPass({ device: f.device });
  f.hooks.write = () => {
    assert.throws(() => pass.encode(f.encoder, f.opts), /in progress/);
    assert.throws(() => pass.retireSubmitted(), /in progress/);
    assert.throws(() => pass.dispose(), /in progress/);
  };
  pass.encode(f.encoder, f.opts);
  f.hooks.fence = () => { delete f.hooks.fence; pass.encode(f.encoder, f.opts); };
  const retirement = pass.retireSubmitted(); f.fences[0].resolve(); await retirement;
  assert.deepEqual(f.buffers.map(b => b.destroyed), [1, 0]);
  const disposal = pass.dispose(); await Promise.resolve(); f.fences[1].resolve(); await disposal;
});

test('rejected retirement retains snapshots for retry; failed disposal remains closed and idempotent', async () => {
  const f = fixture(), pass = await createSpecularReconstructionPass({ device: f.device });
  pass.encode(f.encoder, f.opts);
  const retirement = pass.retireSubmitted();
  f.fences[0].reject(Error('fence failure'));
  await assert.rejects(retirement, /fence failure/);
  assert.equal(f.buffers[0].destroyed, 0);
  const retry = pass.retireSubmitted(); f.fences[1].resolve(); await retry;
  pass.encode(f.encoder, f.opts);
  const disposal = pass.dispose(); await Promise.resolve();
  f.fences[2].reject(Error('device lost'));
  await assert.rejects(disposal, /device lost/);
  assert.equal(f.buffers[1].destroyed, 0);
  assert.equal(pass.dispose(), disposal);
  assert.throws(() => pass.encode(f.encoder, f.opts), /disposed/);
});

test('initialization failures reject without allocating snapshots', async () => {
  for (const stage of ['diagnostics', 'pipeline']) {
    const f = fixture();
    if (stage === 'diagnostics') f.hooks.diagnostics = [{ type: 'error', message: 'invalid WGSL' }];
    else f.hooks.pipeline = () => { throw Error('pipeline rejected'); };
    await assert.rejects(createSpecularReconstructionPass({ device: f.device }), /invalid WGSL|pipeline rejected/);
    assert.equal(f.buffers.length, 0);
  }
  await assert.rejects(createSpecularReconstructionPass(), /Missing device/);
});

test('dispatch uses packed snapshot and falsey encoding exceptions still propagate', async () => {
  const f = fixture(), pass = await createSpecularReconstructionPass({ device: f.device });
  f.hooks.write = () => { f.opts.viewSize[0] = 1000; };
  pass.encode(f.encoder, f.opts);
  assert.deepEqual(f.dispatches, [[3, 2, 1]]);
  f.hooks.dispatch = () => { throw null; };
  let caught = false;
  try { pass.encode(f.encoder, f.opts); } catch (error) { caught = true; assert.equal(error, null); }
  assert.equal(caught, true);
  const disposal = pass.dispose(); await Promise.resolve(); f.fences[0].resolve(); await disposal;
});
