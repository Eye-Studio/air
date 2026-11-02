import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpecularSkyDemandOwner, prepareSpecularSkyDemand } from '../rhi/specular-sky-demand.mjs';

globalThis.GPUBufferUsage ??= { UNIFORM: 64, STORAGE: 128, INDIRECT: 256, COPY_DST: 8, COPY_SRC: 4 };
function harness() {
  const events = [], buffers = [], fences = [];
  const pipeline = name => ({ name, getBindGroupLayout: i => ({ name, i }) });
  const runtime = { classify: pipeline('classify'), finalize: pipeline('finalize') };
  const device = {
    queue: {
      writeBuffer: (buffer, offset, data) => events.push(['write', buffer, offset, [...data]]),
      onSubmittedWorkDone: () => new Promise((resolve, reject) => fences.push({ resolve, reject })),
    },
    createBuffer(descriptor) { const buffer = { ...descriptor, destroyed: 0, destroy() { this.destroyed++; } }; buffers.push(buffer); return buffer; },
    createBindGroup: descriptor => descriptor,
  };
  const encoder = { clearBuffer: buffer => events.push(['clear', buffer]), beginComputePass({ label }) {
    events.push(['begin', label]);
    return { setPipeline: p => events.push(['pipeline', p.name]), setBindGroup: (i, g) => events.push(['group', i, g]),
      dispatchWorkgroups: (...grid) => events.push(['dispatch', ...grid]), end: () => events.push(['end']) };
  } };
  const owner = createSpecularSkyDemandOwner({ device, runtime });
  const input = { encoder, slot: 0, uniform: {}, hit0: {}, hit1: {}, hit2: {}, width: 17, height: 9, minEligible: 100 };
  return { owner, input, encoder, device, buffers, events, fences };
}

test('encodes current view resets, classifier/finalizer and guarded indirect lease', async () => {
  const h = harness();
  assert.throws(() => h.owner.encode(h.input), /view\/config/);
  h.owner.beginFrame();
  const lease = h.owner.encode(h.input);
  await assert.rejects(h.owner.dispose(), /Submit or abort/);
  assert.deepEqual(h.events.filter(e => e[0] === 'write')[0][3], [17, 9, 100, 1]);
  assert.equal(h.events.filter(e => e[0] === 'clear').length, 2);
  assert.deepEqual(h.events.filter(e => e[0] === 'dispatch'), [['dispatch', 3, 2, 1], ['dispatch', 1, 1, 1]]);
  assert.equal(lease.indirectOffset, 16);
  const indirect = [];
  lease.dispatchLut({ dispatchWorkgroupsIndirect: (...args) => indirect.push(args) });
  assert.deepEqual(indirect, [[lease.control, 16]]);
  assert.throws(() => h.owner.encode(h.input), /reused/);
  assert.throws(() => h.owner.beginFrame(), /submit or abort/);
  assert.throws(() => h.owner.afterSubmit({}), /identity/);
  h.owner.afterSubmit(h.encoder);
  assert.throws(() => lease.dispatchLut({}), /Stale/);
  h.owner.beginFrame();
  h.owner.encode(h.input).finish();
  assert.equal(h.buffers.length, 3, 'stable view reuses bounded resources');
  h.owner.abort(h.encoder);
  const disposal = h.owner.dispose();
  await Promise.resolve();
  assert.ok(h.buffers.every(b => b.destroyed === 0));
  h.fences[0].resolve(); await disposal;
  assert.ok(h.buffers.every(b => b.destroyed === 1));
  assert.throws(() => h.owner.beginFrame(), /closed/);
});

test('stereo slots do not alias, replacements retire only after successful fence', async () => {
  const h = harness(); h.owner.beginFrame();
  const left = h.owner.encode(h.input);
  assert.throws(() => h.owner.encode({ ...h.input, slot: 1 }), /distinct immutable/);
  const right = h.owner.encode({ ...h.input, slot: 1, uniform: {} });
  assert.notEqual(left.control, right.control);
  h.owner.afterSubmit(h.encoder); h.owner.beginFrame();
  h.owner.encode({ ...h.input, width: 18 }); h.owner.afterSubmit(h.encoder);
  assert.equal(h.owner.getStatus().retired, 1);
  const failed = h.owner.retire(); h.fences[0].reject(Error('fence failure'));
  await assert.rejects(failed, /fence failure/);
  assert.equal(h.owner.getStatus().retired, 1);
  assert.ok(h.buffers.every(b => !b.destroyed));
  const retired = h.owner.retire(); h.fences[1].resolve(); await retired;
  assert.ok(h.buffers.slice(0, 3).every(b => b.destroyed === 1));
  const disposal = h.owner.dispose(); await Promise.resolve(); h.fences[2].resolve(); await disposal;
  assert.ok(h.buffers.every(b => b.destroyed === 1));
});

test('invalid views do not allocate; abort and failed disposal retain retryable ownership', async () => {
  const h = harness(); h.owner.beginFrame();
  for (const change of [{ slot: 3 }, { width: 0 }, { height: 1.5 }, { minEligible: 0 }])
    assert.throws(() => h.owner.encode({ ...h.input, ...change }), /view\/config/);
  assert.equal(h.buffers.length, 0);
  const lease = h.owner.encode(h.input); h.owner.abort(h.encoder);
  assert.throws(() => lease.dispatchLut({}), /Stale/);
  const failed = h.owner.dispose(); await Promise.resolve(); h.fences[0].reject(Error('device failure'));
  await assert.rejects(failed, /device failure/);
  assert.ok(h.buffers.every(b => !b.destroyed));
  const retry = h.owner.dispose(); await Promise.resolve(); h.fences[1].resolve(); await retry;
  assert.ok(h.buffers.every(b => b.destroyed === 1));
});

test('prepare uses shared selector, validates compilation errors and late closure', async () => {
  const events = [];
  const device = { createShaderModule({ code }) { events.push(code); return { getCompilationInfo: async () => ({ messages: [] }) }; },
    createComputePipelineAsync: async ({ compute }) => ({ entry: compute.entryPoint }) };
  await assert.rejects(prepareSpecularSkyDemand({ device, header: 'x' }), /module selector/);
  const runtime = await prepareSpecularSkyDemand({ device, header: 'x', selectModule: (_, entry) => entry });
  assert.equal(runtime.classify.entry, 'specularSkyDemandClassifyMain');
  assert.equal(runtime.finalize.entry, 'specularSkyDemandFinalizeMain');
  assert.equal(events.length, 2);
  const bad = { ...device, createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [{ type: 'error', message: 'invalid WGSL' }] }) }) };
  await assert.rejects(prepareSpecularSkyDemand({ device: bad, header: 'x', selectModule: x => x }), /invalid WGSL/);
});
