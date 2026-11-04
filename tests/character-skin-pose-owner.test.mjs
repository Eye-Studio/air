import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterSkinPoseOwner, readCharacterSkinPose } from '../rhi/character-skin-pose.mjs';
import { packSkinGpuBind, packSkinGpuPose } from '../engine/character/skin-gpu-input.mjs';

const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function input(n = 2) {
  return {
    source: {
      skinData: {
        vertexCount: n,
        bindPositions: new Float32Array(n * 3).fill(2),
        bindNormals: new Float32Array(n * 3).fill(1),
        skinIndices: new Uint16Array(n * 4),
        skinWeights: new Float32Array(n * 4).fill(0.25),
      },
      boneCount: 1, uvs: Float64Array.from({ length: n * 2 }, (_, i) => i / 3),
    },
    pose: { vertexCount: n, boneMatrices: identity(), bindMatrixInverse: identity(), matrixWorld: identity() },
    previousPositions: new Float32Array(n * 3).fill(7),
  };
}

function mock(options = {}) {
  const writes = [], buffers = [], events = [], descriptors = [], encoders = [];
  let writeAttempts = 0;
  const device = {
    limits: {
      maxBufferSize: 268435456, maxStorageBufferBindingSize: 134217728,
      maxUniformBufferBindingSize: 65536, maxComputeWorkgroupsPerDimension: 65535,
      maxComputeWorkgroupSizeX: 256, maxComputeInvocationsPerWorkgroup: 256,
      maxStorageBuffersPerShaderStage: 8, maxUniformBuffersPerShaderStage: 12,
      maxBindingsPerBindGroup: 1000, maxBindGroups: 4, ...options.limits,
    },
    pushErrorScope(type) { events.push(`push:${type}`); },
    async popErrorScope() { events.push('pop'); return options.scopeError ?? null; },
    createShaderModule(d) {
      descriptors.push(d);
      if (options.moduleError) throw new Error('module failure');
      return { async getCompilationInfo() { return { messages: options.messages ?? [] }; } };
    },
    createBindGroupLayout(d) { descriptors.push(d); return d; },
    createPipelineLayout(d) { descriptors.push(d); return d; },
    async createComputePipelineAsync(d) {
      descriptors.push(d);
      if (options.pipelineError) throw new Error('pipeline failure');
      return d;
    },
    createBuffer(d) {
      if (buffers.length === options.failBuffer) throw new Error('allocation failure');
      const b = { ...d, destroyed: 0, destroy() { b.destroyed++; events.push('destroy'); } };
      buffers.push(b);
      return b;
    },
    createBindGroup(d) {
      if (options.groupError) throw new Error('group failure');
      descriptors.push(d); return d;
    },
    queue: {
      writeBuffer(buffer, offset, data) {
        options.onWrite?.();
        if (options.writeError || writeAttempts++ === options.failWrite) throw new Error('write failure');
        events.push(`write:${buffer.label}`);
        writes.push({ buffer, offset, bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice() });
      },
      async onSubmittedWorkDone() { events.push('drain'); await options.drain; events.push('drained'); },
    },
  };
  function encoder() {
    const calls = [];
    const e = { calls, beginComputePass(d) {
      calls.push(['begin', d]);
      if (options.passError === 'begin') throw new Error('begin failure');
      return {
        setPipeline(p) {
          calls.push(['pipeline', p]);
          if (options.passError === 'pipeline') throw new Error('pipeline failure');
        },
        setBindGroup(i, g) {
          calls.push(['group', i, g]);
          if (options.passError === 'group') throw new Error('group failure');
        },
        dispatchWorkgroups(n) { events.push('dispatch'); calls.push(['dispatch', n]); if (options.dispatchError) throw new Error('dispatch failure'); },
        end() {
          calls.push(['end']);
          if (options.passError === 'end') throw new Error('end failure');
        },
      };
    } };
    encoders.push(e); return e;
  }
  return { device, encoder, writes, buffers, events, descriptors, encoders };
}

test('explicit ABI, static uploads once and dynamic uploads plus status reset per frame; no current CPU pose streams', async () => {
  const m = mock(), owner = await createCharacterSkinPoseOwner(m.device), value = input(65);
  const e = m.encoder(), token = owner.encode(e, value);
  const result = readCharacterSkinPose(token, { device: m.device, encoder: e });
  assert.ok(Object.isFrozen(token));
  assert.ok(Object.isFrozen(result));
  assert.deepEqual(Object.keys(token), []);
  assert.deepEqual(Object.keys(result), ['positions', 'normals', 'previousPositions', 'pose', 'status', 'vertexCount']);
  assert.equal(result.positions, result.pose);
  assert.equal(result.pose.size, 65 * 20);
  assert.equal(result.pose.usage, 128 | 32 | 8 | 4);
  assert.equal(result.normals.size, 65 * 12);
  assert.equal(result.normals.usage, 128 | 32 | 4);
  assert.equal(result.previousPositions.usage, 32 | 8);
  assert.equal(result.status.size, 4);
  assert.equal(result.status.usage, 128 | 8 | 4);
  assert.equal(m.writes.length, 6);
  assert.deepEqual(m.writes[0].bytes, packSkinGpuBind(value.source.skinData, { boneCount: 1 }));
  assert.equal(m.writes[1].offset, 65 * 12);
  assert.deepEqual(m.writes[1].bytes, new Uint8Array(Float32Array.from(value.source.uvs).buffer));
  assert.deepEqual(m.writes[2].bytes, new Uint8Array(packSkinGpuPose(value.pose).bones.buffer));
  assert.deepEqual(m.writes[3].bytes, packSkinGpuPose(value.pose).uniform);
  assert.equal(m.writes.filter(w => w.buffer === result.normals).length, 0);
  assert.equal(m.writes.filter(w => w.buffer === result.pose && w.offset === 0).length, 0);
  assert.deepEqual(e.calls.find(c => c[0] === 'dispatch'), ['dispatch', 2]);
  const layout = m.descriptors.find(d => d.label === 'character skin bindings');
  assert.deepEqual(layout.entries.map(x => [x.binding, x.buffer.type, x.buffer.minBindingSize]), [
    [0, 'read-only-storage', 64], [1, 'read-only-storage', 64], [2, 'uniform', 144], [3, 'storage', 12], [4, 'storage', 12], [5, 'storage', 4],
  ]);
  const group = e.calls.find(c => c[0] === 'group')[2];
  assert.deepEqual(group.entries[5], { binding: 5, resource: { buffer: result.status, offset: 0, size: 4 } });
  assert.equal(m.writes[5].buffer, result.status);
  assert.deepEqual(m.writes[5].bytes, new Uint8Array(4));
  assert.ok(m.events.indexOf('write:character skin status') < m.events.indexOf('dispatch'));
  owner.afterSubmit(e);
  value.source.skinData.bindPositions.fill(NaN);
  value.source.uvs.fill(NaN);
  value.source.boneCount = 900;
  value.source.skinData.vertexCount = 900;
  const second = m.encoder();
  const next = owner.encode(second, value);
  assert.equal(readCharacterSkinPose(next, { device: m.device, encoder: second }).pose, result.pose);
  assert.equal(m.buffers.length, 7);
  assert.equal(m.writes.length, 10);
  assert.equal(m.writes[9].buffer, result.status);
  assert.deepEqual(m.writes[9].bytes, new Uint8Array(4));
  assert.equal(m.events.filter(event => event === 'write:character skin status').length, 2);
  assert.equal(m.events.filter(event => event === 'dispatch').length, 2);
  owner.abort(second);
  await owner.dispose();
});

test('snapshots all mutable data before the very first queue write', async () => {
  const value = input(), expected = structuredClone(value);
  const m = mock({ onWrite() {
    value.source.uvs.fill(99);
    value.source.skinData.bindPositions.fill(99);
    value.pose.boneMatrices.fill(99);
    value.pose.bindMatrixInverse.fill(99);
    value.pose.matrixWorld.fill(99);
    value.previousPositions.fill(99);
  } });
  const owner = await createCharacterSkinPoseOwner(m.device);
  owner.encode(m.encoder(), value);
  assert.deepEqual(m.writes[0].bytes, packSkinGpuBind(expected.source.skinData, { boneCount: 1 }));
  assert.deepEqual(m.writes[1].bytes, new Uint8Array(Float32Array.from(expected.source.uvs).buffer));
  const packed = packSkinGpuPose(expected.pose);
  assert.deepEqual(m.writes[2].bytes, new Uint8Array(packed.bones.buffer));
  assert.deepEqual(m.writes[3].bytes, packed.uniform);
  assert.deepEqual(m.writes[4].bytes, new Uint8Array(expected.previousPositions.buffer));
  await owner.dispose();
});

test('strict source, pose, previous and affine validation precedes allocations, writes and dispatch', async () => {
  const mutations = [
    x => { x.source = null; },
    x => { x.source.skinData.vertexCount = 1048577; },
    x => { x.source.boneCount = 65537; },
    x => { x.source.skinData.bindPositions[0] = NaN; },
    x => { x.source.skinData.bindNormals[0] = Infinity; },
    x => { x.source.skinData.skinIndices[0] = 1; },
    x => { x.source.skinData.skinWeights[0] = NaN; },
    x => { x.source.uvs = [0]; },
    x => { x.source.uvs[0] = 1e39; },
    x => { x.source.uvs = new Float32Array(new SharedArrayBuffer(16)); },
    x => { x.pose.vertexCount = 1; },
    x => { x.pose.boneMatrices = [...identity(), ...identity()]; },
    x => { x.pose.boneMatrices[3] = Number.MIN_VALUE; },
    x => { x.pose.matrixWorld[15] += Number.EPSILON; },
    x => { x.pose.bindMatrixInverse[0] = 1e39; },
    x => { x.previousPositions = new Float64Array(6); },
    x => { x.previousPositions = new Float32Array(5); },
    x => { x.previousPositions[0] = NaN; },
    x => { x.previousPositions = new Float32Array(new SharedArrayBuffer(24)); },
  ];
  const m = mock(), owner = await createCharacterSkinPoseOwner(m.device);
  for (const mutate of mutations) {
    const value = input(); mutate(value);
    const encoder = m.encoder();
    assert.throws(() => owner.encode(encoder, value));
    assert.equal(m.writes.length, 0);
    assert.equal(m.buffers.length, 0);
    assert.equal(encoder.calls.length, 0);
  }
  owner.encode(m.encoder(), input());
  await owner.dispose();
});

test('device buffer, binding and dispatch limits reject before writes, inclusive boundary accepts', async () => {
  for (const limits of [
    { maxBufferSize: 143 }, { maxStorageBufferBindingSize: 127 }, { maxComputeWorkgroupsPerDimension: 0 },
  ]) {
    const m = mock({ limits }), owner = await createCharacterSkinPoseOwner(m.device);
    assert.throws(() => owner.encode(m.encoder(), input()), /exceeds/);
    assert.equal(m.buffers.length, 0);
    assert.equal(m.writes.length, 0);
    await owner.dispose();
  }
  const m = mock({ limits: { maxBufferSize: 144, maxStorageBufferBindingSize: 128, maxComputeWorkgroupsPerDimension: 1 } });
  const owner = await createCharacterSkinPoseOwner(m.device);
  owner.encode(m.encoder(), input());
  await owner.dispose();
  for (const limits of [{ maxComputeWorkgroupSizeX: 63 }, { maxComputeInvocationsPerWorkgroup: 63 },
    { maxStorageBuffersPerShaderStage: 4 }, { maxUniformBufferBindingSize: 143 },
    { maxBindingsPerBindGroup: 5 }, { maxBindGroups: 0 }, { maxUniformBuffersPerShaderStage: 0 }]) {
    await assert.rejects(createCharacterSkinPoseOwner(mock({ limits }).device), /exceeds/);
  }
});

test('real branded tokens allow both eyes and refit repeated reads, never raw, cloned, stale or foreign tokens', async () => {
  const m = mock(), owner = await createCharacterSkinPoseOwner(m.device), e = m.encoder();
  const token = owner.encode(e, input()), context = { device: m.device, encoder: e };
  const first = readCharacterSkinPose(token, context);
  for (let i = 0; i < 6; i++) assert.equal(readCharacterSkinPose(token, context), first);
  for (const fake of [null, undefined, 1, {}, { ...token }, structuredClone(token), first, Object.create(token)]) {
    assert.throws(() => readCharacterSkinPose(fake, context), /Invalid/);
  }
  assert.throws(() => readCharacterSkinPose(token, { ...context, device: mock().device }), /foreign/);
  assert.throws(() => readCharacterSkinPose(token, { ...context, encoder: m.encoder() }), /foreign/);
  assert.throws(() => owner.encode(e, input()), /already/);
  assert.throws(() => owner.encode(m.encoder(), input()), /already/);
  assert.throws(() => owner.afterSubmit(m.encoder()), /matching/);
  assert.equal(readCharacterSkinPose(token, context), first);
  owner.afterSubmit(e);
  assert.throws(() => readCharacterSkinPose(token, context), /stale/);
  assert.throws(() => owner.encode(e, input()), /already/);
  const second = m.encoder(), next = owner.encode(second, input());
  owner.abort(second);
  assert.throws(() => readCharacterSkinPose(next, { device: m.device, encoder: second }), /stale/);
  assert.throws(() => owner.abort(second), /matching/);
  await owner.dispose();
});

test('source object identity owns snapshots, not mutable array identity', async () => {
  const m = mock(), owner = await createCharacterSkinPoseOwner(m.device), value = input();
  const e = m.encoder(); owner.encode(e, value); owner.afterSubmit(e);
  value.source = { ...value.source };
  owner.encode(m.encoder(), value);
  assert.equal(m.buffers.length, 14);
  assert.equal(m.writes.length, 12);
  assert.notEqual(m.buffers[6], m.buffers[13]);
  await owner.dispose();
});

test('two consumers share one publication until submit or abort, without retiring borrowed buffers', async () => {
  const m = mock(), owner = await createCharacterSkinPoseOwner(m.device), value = input();
  let previousToken;
  for (const finish of ['afterSubmit', 'abort']) {
    const encoder = m.encoder(), context = { device: m.device, encoder };
    const token = owner.encode(encoder, value);
    const raster = readCharacterSkinPose(token, context);
    const refit = readCharacterSkinPose(token, context);
    assert.equal(raster, refit);
    assert.equal(raster.positions, refit.pose);
    assert.equal(readCharacterSkinPose(token, context), raster);
    if (previousToken) assert.throws(() => readCharacterSkinPose(previousToken, context), /stale/);
    owner[finish](encoder);
    assert.throws(() => readCharacterSkinPose(token, context), /stale/);
    assert.throws(() => owner[finish](encoder), /matching/);
    assert.throws(() => owner.encode(encoder, value), /already/);
    assert.ok(m.buffers.every(buffer => buffer.destroyed === 0));
    assert.equal(m.events.includes('drain'), false);
    previousToken = token;
  }
  assert.equal(m.buffers.length, 7);
  assert.equal(m.writes.length, 10);
  assert.equal(m.events.filter(event => event === 'dispatch').length, 2);
  await owner.dispose();
  assert.ok(m.buffers.every(buffer => buffer.destroyed === 1));
});

test('foreign device, encoder and owner contexts cannot consume or invalidate either live publication', async () => {
  const a = mock(), b = mock();
  const ownerA = await createCharacterSkinPoseOwner(a.device);
  const ownerB = await createCharacterSkinPoseOwner(b.device);
  const encoderA = a.encoder(), encoderB = b.encoder();
  const contextA = { device: a.device, encoder: encoderA };
  const contextB = { device: b.device, encoder: encoderB };
  const tokenA = ownerA.encode(encoderA, input()), tokenB = ownerB.encode(encoderB, input());
  const buffersA = readCharacterSkinPose(tokenA, contextA);
  const buffersB = readCharacterSkinPose(tokenB, contextB);
  for (const context of [contextB, { ...contextA, device: b.device }, { ...contextA, encoder: encoderB }]) {
    assert.throws(() => readCharacterSkinPose(tokenA, context), /foreign/);
  }
  assert.throws(() => readCharacterSkinPose(tokenB, contextA), /foreign/);
  for (const finish of ['abort', 'afterSubmit']) {
    assert.throws(() => ownerA[finish](encoderB), /matching/);
    assert.throws(() => ownerB[finish](encoderA), /matching/);
    assert.equal(readCharacterSkinPose(tokenA, contextA), buffersA);
    assert.equal(readCharacterSkinPose(tokenB, contextB), buffersB);
  }
  ownerA.abort(encoderA);
  await ownerA.dispose();
  assert.equal(readCharacterSkinPose(tokenB, contextB), buffersB);
  assert.ok(b.buffers.every(buffer => buffer.destroyed === 0));
  ownerB.afterSubmit(encoderB);
  await ownerB.dispose();
});

test('each partial upload and compute failure requires matching abort, permits fresh-encoder recovery and drains cleanup', async t => {
  const failures = [
    ...Array.from({ length: 6 }, (_, failWrite) => ({ failWrite })),
    ...['begin', 'pipeline', 'group', 'end'].map(passError => ({ passError })),
    { dispatchError: true },
  ];
  for (const failure of failures) await t.test(JSON.stringify(failure), async () => {
    let release;
    const options = { ...failure, drain: new Promise(resolve => { release = resolve; }) };
    const m = mock(options), owner = await createCharacterSkinPoseOwner(m.device), value = input();
    const failedEncoder = m.encoder();
    assert.throws(() => owner.encode(failedEncoder, value), /failure/);
    assert.equal(m.writes.length, failure.failWrite ?? 6);
    if (failure.passError && failure.passError !== 'begin' || failure.dispatchError) {
      assert.equal(failedEncoder.calls.at(-1)[0], 'end');
      assert.equal(failedEncoder.calls.filter(call => call[0] === 'end').length, 1);
    }
    assert.throws(() => owner.abort(m.encoder()), /matching/);
    assert.throws(() => owner.afterSubmit(m.encoder()), /matching/);
    assert.throws(() => owner.encode(m.encoder(), value), /already/);
    assert.ok(m.buffers.every(buffer => buffer.destroyed === 0));
    owner.abort(failedEncoder);
    assert.throws(() => owner.encode(failedEncoder, value), /already/);
    delete options.failWrite;
    delete options.passError;
    delete options.dispatchError;
    const recoveryEncoder = m.encoder(), writesBefore = m.writes.length;
    const token = owner.encode(recoveryEncoder, value);
    assert.equal(readCharacterSkinPose(token, { device: m.device, encoder: recoveryEncoder }).vertexCount, 2);
    assert.equal(m.buffers.length, 7);
    assert.equal(m.writes.length - writesBefore, failure.failWrite < 2 ? 6 : 4);
    owner.afterSubmit(recoveryEncoder);
    const pending = owner.dispose();
    assert.equal(owner.dispose(), pending);
    assert.ok(m.buffers.every(buffer => buffer.destroyed === 0));
    release();
    await pending;
    assert.ok(m.buffers.every(buffer => buffer.destroyed === 1));
    assert.ok(m.events.indexOf('drained') < m.events.indexOf('destroy'));
  });
});

test('partial buffer/group creation failures clean every allocated buffer without uploads', async () => {
  for (const options of [...Array.from({ length: 7 }, (_, failBuffer) => ({ failBuffer })), { groupError: true }]) {
    const m = mock(options), owner = await createCharacterSkinPoseOwner(m.device);
    assert.throws(() => owner.encode(m.encoder(), input()), /failure/);
    assert.equal(m.writes.length, 0);
    assert.ok(m.buffers.every(b => b.destroyed === 1));
    await owner.dispose();
    assert.ok(m.buffers.every(b => b.destroyed === 1));
  }
});

test('compile diagnostics, pipeline rejection and scope errors fail factory and balance scopes', async () => {
  for (const options of [{ moduleError: true }, { messages: [{ type: 'error', message: 'bad WGSL' }] },
    { pipelineError: true }, { scopeError: { message: 'bad layout' } }]) {
    const m = mock(options);
    await assert.rejects(createCharacterSkinPoseOwner(m.device), /failure|bad/);
    assert.deepEqual(m.events, ['push:validation', 'pop']);
    assert.equal(m.buffers.length, 0);
  }
});

test('write/encode errors require abort and retain potentially queued resources until drain', async () => {
  for (const options of [{ writeError: true }, { dispatchError: true }]) {
    const m = mock(options), owner = await createCharacterSkinPoseOwner(m.device), e = m.encoder();
    assert.throws(() => owner.encode(e, input()), /failure/);
    assert.throws(() => owner.encode(m.encoder(), input()), /already/);
    assert.ok(m.buffers.every(b => b.destroyed === 0));
    if (options.dispatchError) assert.equal(e.calls.at(-1)[0], 'end');
    owner.abort(e);
    await owner.dispose();
    assert.ok(m.buffers.every(b => b.destroyed === 1));
    assert.ok(m.events.indexOf('drained') < m.events.indexOf('destroy'));
  }
});

test('dispose invalidates immediately, is promise-idempotent and drains before any destroy', async () => {
  let release;
  const drain = new Promise(resolve => { release = resolve; });
  const m = mock({ drain }), owner = await createCharacterSkinPoseOwner(m.device), e = m.encoder();
  const token = owner.encode(e, input());
  const status = readCharacterSkinPose(token, { device: m.device, encoder: e }).status;
  const pending = owner.dispose();
  assert.equal(owner.dispose(), pending);
  assert.throws(() => readCharacterSkinPose(token, { device: m.device, encoder: e }), /stale/);
  assert.throws(() => owner.encode(m.encoder(), input()), /disposed/);
  assert.throws(() => owner.afterSubmit(e), /disposed/);
  assert.ok(m.buffers.every(b => b.destroyed === 0));
  assert.equal(status.destroyed, 0);
  release(); await pending;
  assert.ok(m.buffers.every(b => b.destroyed === 1));
  assert.equal(status.destroyed, 1);
  assert.equal(owner.dispose(), pending);
});

test('queue drain rejection retains buffers until an explicit successful retirement retry', async () => {
  const m = mock({ drain: Promise.reject(new Error('device lost')) });
  // Attach the rejection immediately; the mocked queue observes it at disposal.
  const owner = await createCharacterSkinPoseOwner(m.device);
  owner.encode(m.encoder(), input());
  const disposal = owner.dispose();
  await assert.rejects(disposal, /device lost/);
  assert.ok(m.buffers.every(b => b.destroyed === 0));
  m.device.queue.onSubmittedWorkDone = async () => {};
  const retry = owner.dispose();
  assert.notEqual(retry, disposal);
  await retry;
  assert.equal(owner.dispose(), retry);
  assert.ok(m.buffers.every(b => b.destroyed === 1));
});

test('preflight getters cannot reenter or publish after disposal', async () => {
  const m = mock(), owner = await createCharacterSkinPoseOwner(m.device), value = input();
  const nested = m.encoder(), outer = m.encoder();
  const observed = {...value,get pose() {
    assert.throws(() => owner.encode(nested,value), /reentry/);
    return value.pose;
  }};
  const token = owner.encode(outer,observed);
  assert.equal(readCharacterSkinPose(token,{device:m.device,encoder:outer}).vertexCount,2);
  owner.abort(outer);
  await owner.dispose();
  const other = mock(), closing = await createCharacterSkinPoseOwner(other.device);
  let retirement;
  assert.throws(() => closing.encode(other.encoder(), {...value,get pose() {
    retirement = closing.dispose(); return value.pose;
  }}), /disposed during preflight/);
  assert.equal(other.buffers.length,0); assert.equal(other.writes.length,0);
  await retirement;
});
