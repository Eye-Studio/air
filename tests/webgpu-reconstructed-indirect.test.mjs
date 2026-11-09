import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPointSkyControllerProgram } from '../tools/point-sky-controller-gpu.mjs';
import { createWebGPUReconstructedIndirect } from '../rhi/webgpu-reconstructed-indirect.mjs';

// Host ownership/order checks only. No WGSL compilation, GPU or image validation.
const program = await buildPointSkyControllerProgram();
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const turn = () => new Promise(resolve => setImmediate(resolve));
const oldBufferUsage = globalThis.GPUBufferUsage, oldTextureUsage = globalThis.GPUTextureUsage;
test.before(() => {
  globalThis.GPUBufferUsage = { UNIFORM: 64, STORAGE: 128, COPY_SRC: 4, COPY_DST: 8 };
  globalThis.GPUTextureUsage = { TEXTURE_BINDING: 4, STORAGE_BINDING: 8, COPY_SRC: 1, COPY_DST: 2 };
});
test.after(() => {
  if (oldBufferUsage === undefined) delete globalThis.GPUBufferUsage;
  else globalThis.GPUBufferUsage = oldBufferUsage;
  if (oldTextureUsage === undefined) delete globalThis.GPUTextureUsage;
  else globalThis.GPUTextureUsage = oldTextureUsage;
});

function fixture(options = {}) {
  const lost = deferred(), fence = deferred(), owned = [], compiles = [], writes = [], events = [];
  let fenceCalls = 0;
  const make = spec => {
    if (options.failResource?.(spec)) throw Error('allocation failed');
    const resource = { spec, size:spec.size, destroyed: 0, destroy() { this.destroyed++; },
      createView() { return { texture: this }; } };
    owned.push(resource);
    return resource;
  };
  const device = {
    lost: lost.promise,
    limits: { minUniformBufferOffsetAlignment: 256, maxTextureDimension2D: 16384,
      maxBufferSize: 256 * 1024 * 1024, maxStorageBufferBindingSize: 128 * 1024 * 1024 },
    queue: {
      writeBuffer(buffer, offset, data) { writes.push({ buffer, offset, data: data.slice() }); },
      onSubmittedWorkDone() { fenceCalls++; return options.fence ? options.fence() : fence.promise; },
    },
    createBuffer: make, createTexture: make,
    createBindGroupLayout: spec => ({ spec }), createPipelineLayout: spec => ({ spec }),
    createBindGroup(spec) { if (options.failGroup?.(spec)) throw Error('group failed'); return { spec }; },
  };
  const owner = createWebGPUReconstructedIndirect({
    device, ...program, selector: program.selector,
    sceneLayoutDescriptor: { entries: program.contracts.sceneLayout },
    indirectLayoutDescriptor: { entries: program.contracts.layouts.indirect },
    bodyRadius: 6371000, maxFrames: options.maxFrames ?? 3, maxTiles:options.maxTiles??4096, exactFallback:options.exactFallback??false,
    async compile(request) {
      compiles.push(request);
      await options.compile?.(request);
      return { request, getBindGroupLayout: i => request.layout.spec.bindGroupLayouts[i] };
    },
  });
  const sceneEntries = program.contracts.sceneLayout.map(e => ({ binding: e.binding,
    resource: e.buffer ? { buffer: { binding: e.binding } } : { binding: e.binding } }));
  const geometry = Object.fromEntries([['terrain', 16], ['relief', 18]].map(([name, binding]) =>
    [name, { buffer: sceneEntries.find(e => e.binding === binding).resource.buffer, epoch: Object.freeze({}) }]));
  const views = Object.fromEntries(['gbufHit0View', 'gbufHit1View', 'gbufHit2View', 'gbufHit3View',
    'fxScratchView', 'fxTempView'].map(k => [k, { k }]));
  const frame = (width = 65, height = 3, eye = 5, sign = -1) => {
    const f = new Float32Array(124);
    f.set([width, height, eye]); f[7] = 60; f[72 + 2] = 1; f[76] = 1; f[80 + 1] = 1;
    f[119] = sign; f[123] = 123;
    return f;
  };
  const encoder = (fail = () => false) => ({
    clearBuffer(buffer, offset, size) { events.push({ type: 'clear', buffer, offset, size }); },
    copyBufferToBuffer(a, offset, b, targetOffset, size) { events.push({ type: 'copy', a, b, size }); },
    beginComputePass(spec) {
      events.push({ type: 'begin', label: spec.label });
      return {
        setPipeline(pipeline) {
          if (fail(pipeline.request.entryPoint, events)) throw Error('encode failed');
          events.push({ type: 'pipeline', pipeline });
        },
        setBindGroup(g, group, dynamic = []) {
          assert.equal(dynamic.length, group.spec.layout.spec.entries.filter(e => e.buffer?.hasDynamicOffset).length);
          events.push({ type: 'group', g, group, dynamic: [...dynamic] });
        },
        dispatchWorkgroups(x, y = 1) { events.push({ type: 'dispatch', x, y }); },
        end() { events.push({ type: 'end' }); },
      };
    },
  });
  const encode = (e, extra = {}) => owner.encode({ encoder: e, uniforms: frame(), renderOrigin: [6371000, 0.125, 0],
    sceneEntries, geometry, views, width: 65, height: 3, targetWidth: 70, targetHeight: 3, ...extra });
  return { device, owner, owned, compiles, writes, events, frame, encoder, encode, sceneEntries, geometry, views,
    lost, fence, fenceCalls: () => fenceCalls };
}
const outerResources = m => m.owned.filter(r => ['reconstructed-indirect-frame', 'indirect-zero-base',
  'indirect-sparse-radiance', 'indirect-reconstruction-coverage'].includes(r.spec.label));

test('lazy shared prepare compiles ten unique kernels: two outer and eight inner', async () => {
  const m = fixture();
  assert.equal(m.encode(m.encoder()), null);
  assert.equal(m.owned.length, 0); assert.equal(m.compiles.length, 0);
  const p = m.owner.prepare(); assert.equal(m.owner.prepare(), p); await p;
  assert.equal(m.compiles.length, 10);
  assert.deepEqual(m.compiles.slice(0, 2).map(r => r.entryPoint), ['indirectZeroBaseMain', 'indirectReconstructMain']);
  assert.equal(new Set(m.compiles.map(r => r.code + r.entryPoint + JSON.stringify(r.bindGroups))).size, 10);
  assert.equal(m.compiles.filter(r => r.entryPoint === 'bodyQueryMain').length, 1);
  assert.equal(m.owner.status().ready, true);
  await m.owner.dispose(); assert.ok(m.owned.every(r => r.destroyed === 1));
});

test('exact fallback is mask-gated after reconstruction and both owners must retire before slot reuse',async()=>{
  const m=fixture({exactFallback:true,maxFrames:1});await m.owner.prepare();
  assert.equal(m.compiles.length,12);
  assert.equal(m.compiles.filter(r=>r.entryPoint==='bodyQueryMain').length,1);
  const e=m.encoder(),ticket=m.encode(e);assert.equal(ticket.exactFallback,true);
  const steps=m.events.filter(e=>e.type==='pipeline').map(e=>e.pipeline.request.entryPoint);
  const reconstruction=steps.indexOf('indirectReconstructMain');assert.ok(reconstruction>0);
  assert.ok(steps.slice(reconstruction+1).includes('indirectSkyClassifyMain'));
  const mask=m.events.filter(e=>e.type==='group').flatMap(e=>e.group.spec.entries).find(e=>e.binding===5&&e.resource?.buffer===ticket.coverageBuffer);
  assert.ok(mask,'Fallback borrows the actual reconstruction coverage buffer');
  const done=m.owner.afterSubmit(e);assert.equal(m.fenceCalls(),2);
  assert.equal(m.owner.afterSubmit(e),done);assert.equal(m.encode(m.encoder()),null);
  m.fence.resolve();await done;assert.equal(m.owner.status().busySlots,0);
  await m.owner.dispose();assert.ok(m.owned.every(r=>r.destroyed===1));
});

test('a slower fallback fence retains reconstruction textures after the sparse fence finishes',async()=>{
  const first=deferred(),second=deferred();let call=0;
  const m=fixture({exactFallback:true,maxFrames:1,fence:()=>call++===0?first.promise:second.promise});
  await m.owner.prepare();const e=m.encoder();m.encode(e);const done=m.owner.afterSubmit(e);
  let finished=false;done.then(()=>{finished=true;});first.resolve();await turn();
  assert.equal(finished,false);assert.equal(m.owner.status().busySlots,1);
  assert.equal(m.encode(m.encoder()),null);assert.ok(m.owned.every(r=>r.destroyed===0));
  second.resolve();await done;assert.equal(m.owner.status().busySlots,0);await m.owner.dispose();
});

test('failed child admission blocks new views even when an outer slot is still free',async()=>{
  const failed=deferred();let calls=0;
  const m=fixture({exactFallback:true,maxFrames:2,fence:()=>calls++===0?failed.promise:Promise.resolve()});
  await m.owner.prepare();const e=m.encoder();m.encode(e);
  const done=m.owner.afterSubmit(e),rejected=assert.rejects(done,/queue failed/);
  failed.reject(Error('queue failed'));await turn();
  assert.equal(m.owner.status().ready,false);assert.equal(m.owner.status().inner.ready,false);
  const before=[m.owned.length,m.writes.length,m.events.length];assert.equal(m.encode(m.encoder()),null);
  assert.deepEqual([m.owned.length,m.writes.length,m.events.length],before);
  const disposed=m.owner.dispose(),disposalRejected=assert.rejects(disposed,AggregateError);
  m.lost.resolve();await rejected;await disposalRejected;assert.ok(m.owned.every(r=>r.destroyed===1));
});

test('full-resolution fallback plan rejects before outer allocation when only the sparse plan fits',async()=>{
  const m=fixture({exactFallback:true,maxTiles:1});await m.owner.prepare();
  const before=[m.owned.length,m.writes.length,m.events.length];
  assert.throws(()=>m.encode(m.encoder()),/tileCount exceeds maxTiles/);
  assert.deepEqual([m.owned.length,m.writes.length,m.events.length],before);
  assert.equal(m.owner.status().pendingEncoders,0);assert.equal(m.owner.status().liveTickets,0);
  await m.owner.dispose();
});

test('two views snapshot immutable 124-to-128 uniforms and own distinct sparse/coverage slots', async () => {
  const m = fixture({ maxFrames: 2 }); await m.owner.prepare();
  const e = m.encoder(), f = m.frame(), before = f.slice();
  const left = m.encode(e, { uniforms: f });
  assert.deepEqual(f, before);
  f[2] = 70; f[119] = 1; f[123] = 456;
  const right = m.encode(e, { uniforms: f, targetWidth: 140 }); f.fill(0);
  for (const label of ['reconstructed-indirect-frame', 'indirect-frame-snapshot']) {
    const uploads = m.writes.filter(w => w.buffer.spec.label === label);
    assert.equal(uploads.length, 2); assert.notEqual(uploads[0].buffer, uploads[1].buffer);
    assert.deepEqual(uploads.map(w => [...w.data.slice(0, 3)]), [[65, 3, 5], [65, 3, 70]]);
    assert.deepEqual(uploads.map(w => w.data[119]), [-1, 1]);
    assert.deepEqual(uploads.map(w => w.data[123]), [123, 456]);
    for (const w of uploads) { assert.equal(w.data.length, 128); assert.deepEqual([...w.data.slice(124)], [0, 0, 0, 0]); }
  }
  assert.notEqual(left.sparseTexture, right.sparseTexture); assert.notEqual(left.coverageBuffer, right.coverageBuffer);
  assert.equal(left.coverageBuffer.spec.size, 65 * 3 * 4);
  assert.deepEqual(left.sparseTexture.spec.size, [70, 3]); assert.deepEqual(right.sparseTexture.spec.size, [140, 3]);
  assert.equal(m.owner.status().busySlots, 2); assert.equal(m.owner.status().inner.busySlots, 2);
  assert.equal(m.encode(m.encoder()), null);
  m.owner.discard(e); await m.owner.dispose(); assert.ok(m.owned.every(r => r.destroyed === 1));
});

test('zero then exact sparse stages then reconstruction; full camera with ceil-half execution plan', async () => {
  const m = fixture(); await m.owner.prepare(); const e = m.encoder(); const result = m.encode(e);
  const pipelines = m.events.filter(e => e.type === 'pipeline').map(e => e.pipeline.request.entryPoint);
  assert.equal(pipelines.length, 12); assert.equal(pipelines[0], 'indirectZeroBaseMain');
  assert.equal(pipelines[1], 'indirectSkyClassifyMain');
  assert.equal(pipelines.at(-2), 'indirectSkyResolveMain'); assert.equal(pipelines.at(-1), 'indirectReconstructMain');
  assert.deepEqual(m.events.filter(e => e.type === 'begin').map(e => e.label),
    ['indirect-zero-base', 'indirect-continuation-tile', 'indirect-reconstruction']);
  const tile = m.writes.find(w => w.buffer.spec.label === 'indirect-tile').data;
  const words = new DataView(tile.buffer, tile.byteOffset, tile.byteLength);
  assert.equal(words.getUint32(8, true), 33); assert.equal(words.getUint32(12, true), 2);
  const groups = m.events.filter(e => e.type === 'group' && e.g === 1).map(e => e.group.spec.entries);
  const zero = groups[0].find(e => e.binding === 1).resource;
  const last = groups.at(-1);
  assert.equal(groups[0][0].resource, m.views.fxScratchView);
  assert.ok(groups.slice(1, -1).some(entries => entries.some(e => e.binding === 8 && e.resource === zero)));
  assert.ok(groups.slice(1, -1).some(entries => entries.some(e => e.binding === 9 && e.resource.texture === result.sparseTexture)));
  assert.equal(last[3].resource.texture, result.sparseTexture);
  assert.equal(last[4].resource, m.views.fxScratchView); assert.equal(last[5].resource, m.views.fxTempView);
  assert.equal(last[6].resource.buffer, result.coverageBuffer);
  assert.deepEqual(m.events.filter(e => e.type === 'dispatch').at(-1), { type: 'dispatch', x: 9, y: 1 });
  m.owner.discard(e); await m.owner.dispose();
});

test('afterSubmit is idempotent with the same pending promise and slot cannot reuse until fence', async () => {
  const m = fixture({ maxFrames: 1 }); await m.owner.prepare(); const e = m.encoder(); m.encode(e);
  await assert.rejects(m.owner.dispose(), /Submit or discard/);
  const done = m.owner.afterSubmit(e); assert.equal(m.owner.afterSubmit(e), done); assert.equal(m.fenceCalls(), 1);
  const counts = [m.owned.length, m.writes.length, m.events.length];
  assert.equal(m.encode(m.encoder()), null); assert.deepEqual([m.owned.length, m.writes.length, m.events.length], counts);
  assert.equal(m.owner.status().busySlots, 1); assert.throws(() => m.owner.discard(e), /Submitted/);
  assert.throws(() => m.encode(e), /Fresh/);
  m.fence.resolve(); await done; assert.equal(m.owner.status().busySlots, 0);
  assert.equal(m.owner.afterSubmit(e), done);
  const next = m.encoder(); assert.ok(m.encode(next)); assert.equal(m.owned.length, counts[0]);
  m.owner.discard(next); await m.owner.dispose(); assert.ok(m.owned.every(r => r.destroyed === 1));
});

test('same-encoder multi-view submission uses one fence and retires both owners together', async () => {
  const m = fixture({ maxFrames: 2 }); await m.owner.prepare(); const e = m.encoder();
  const a = m.encode(e), b = m.encode(e, { uniforms: m.frame(65, 3, 70, 1), targetWidth: 140 });
  assert.notEqual(a.coverageBuffer, b.coverageBuffer);
  const done = m.owner.afterSubmit(e);
  assert.equal(m.owner.afterSubmit(e), done); assert.equal(m.fenceCalls(), 1);
  assert.equal(m.owner.status().pendingEncoders, 0); assert.equal(m.owner.status().inner.pendingEncoders, 0);
  assert.equal(m.owner.status().liveTickets, 2); assert.equal(m.owner.status().inner.liveTickets, 2);
  assert.equal(m.owner.status().busySlots, 2); assert.equal(m.owner.status().inner.busySlots, 2);
  const disposed = m.owner.dispose(); let retired = false;
  disposed.then(() => { retired = true; });
  await turn(); assert.equal(retired, false); assert.ok(m.owned.every(r => r.destroyed === 0));
  m.fence.resolve(); await done; await disposed;
  assert.equal(m.owner.status().liveTickets, 0); assert.equal(m.owner.status().inner.liveTickets, 0);
  assert.equal(m.owner.status().slots, 0); assert.equal(m.owner.status().inner.slots, 0);
  assert.ok(m.owned.every(r => r.destroyed === 1));
});

test('jitter, ray Y sign, malformed frame/rect and output aliases reject before outer allocation', async () => {
  const m = fixture(); await m.owner.prepare();
  const changed = (index, value) => { const f = m.frame(); f[index] = value; return f; };
  const invalid = [{ uniforms: changed(107, 1) }, { uniforms: changed(119, 0) }, { uniforms: changed(119, 2) },
    { uniforms: changed(119, NaN) }, { uniforms: changed(4, Infinity) }, { uniforms: new Float32Array(123) },
    { uniforms: Array.from(m.frame()) }, { uniforms: changed(2, 0.5) }, { uniforms: changed(2, -1) },
    { width: 64 }, { height: 0 }, { targetWidth: 69 }, { targetHeight: 2 }, { targetWidth: 16385 },
    { renderOrigin: [NaN, 0, 0] }, { renderOrigin: [0, 0] }, { views: { ...m.views, gbufHit0View: null } },
    ...Object.values(m.views).filter(v => v !== m.views.fxTempView).map(v => ({ views: { ...m.views, fxTempView: v } }))];
  for (const extra of invalid) {
    const counts = [m.owned.length, m.writes.length, m.events.length];
    assert.throws(() => m.encode(m.encoder(), extra));
    assert.deepEqual([m.owned.length, m.writes.length, m.events.length], counts);
    assert.equal(m.owner.status().busySlots, 0);
  }
  assert.equal(outerResources(m).length, 0); await m.owner.dispose();
});

for (const kind of ['geometry', 'scene entries', 'sky', 'encoder']) {
  test(`malformed ${kind} rejects before outer allocation or any encoder commands`, async () => {
    const m = fixture(); await m.owner.prepare(); const e = kind === 'encoder' ? {} : m.encoder();
    const extra = kind === 'geometry' ? { geometry: { ...m.geometry, terrain: { buffer: {}, epoch: {} } } }
      : kind === 'scene entries' ? { sceneEntries: [] }
      : kind === 'sky' ? { sky: {} } : {};
    const counts = [m.owned.length, m.writes.length, m.events.length];
    try {
      assert.throws(() => m.encode(e, extra));
      assert.deepEqual([m.owned.length, m.writes.length, m.events.length], counts,
        'Validate all borrowed input contracts before acquiring outer resources or encoding zero');
      assert.equal(m.owner.status().pendingEncoders, 0);
    } finally {
      m.owner.discard(e); await m.owner.dispose();
    }
  });
}

test('partial encoding failures poison the whole encoder and require discard at every stage', async () => {
  for (const stage of ['indirectZeroBaseMain', 'indirectSkyClassifyMain', 'indirectReconstructMain']) {
    const m = fixture(); await m.owner.prepare(); const e = m.encoder(entry => entry === stage);
    assert.throws(() => m.encode(e), /encode failed/);
    assert.equal(m.owner.status().busySlots, 1); assert.equal(m.owner.status().pendingEncoders, 1);
    assert.throws(() => m.owner.afterSubmit(e), /Discard/); assert.throws(() => m.encode(e), /Fresh/);
    await assert.rejects(m.owner.dispose(), /Submit or discard/);
    m.owner.discard(e); assert.equal(m.owner.status().busySlots, 0); assert.equal(m.owner.status().inner.busySlots, 0);
    assert.equal(m.owner.status().pendingEncoders, 0); assert.throws(() => m.encode(e), /Fresh/);
    assert.equal(m.events.filter(e => e.type === 'begin').length, m.events.filter(e => e.type === 'end').length);
    m.owner.discard(e); m.owner.discard(null);
    await m.owner.dispose(); assert.ok(m.owned.every(r => r.destroyed === 1));
  }
});

test('rejected and synchronously thrown fences retain slots until loss; dispose releases outer resources after inner error', async () => {
  for (const sync of [false, true]) {
    const rejected = deferred();
    const m = fixture({ maxFrames: 1, fence: () => {
      if (sync) throw Error('queue failed');
      return rejected.promise;
    } });
    await m.owner.prepare(); const e = m.encoder(); m.encode(e);
    const done = m.owner.afterSubmit(e), rejection = assert.rejects(done, /queue failed/);
    if (!sync) rejected.reject(Error('queue failed'));
    let settled = false; done.finally(() => { settled = true; }).catch(() => {});
    await turn(); assert.equal(settled, false);
    assert.equal(m.owner.status().busySlots, 1); assert.equal(m.owner.status().inner.busySlots, 1);
    assert.equal(m.encode(m.encoder()), null);
    assert.ok(m.owned.every(r => r.destroyed === 0));
    const disposed = m.owner.dispose(), disposalRejection = assert.rejects(disposed, AggregateError);
    assert.equal(m.owner.dispose(), disposed); await turn(); assert.ok(m.owned.every(r => r.destroyed === 0));
    m.lost.resolve({ reason: 'unknown' }); await rejection; await disposalRejection;
    assert.equal(m.owner.status().busySlots, 0); assert.equal(m.owner.status().liveTickets, 0);
    assert.ok(m.owned.every(r => r.destroyed === 1)); assert.equal(m.owner.status().slots, 0);
  }
});

test('close during either outer compilation or inner preparation drains and stops later kernels', async () => {
  for (const index of [1, 2, 3]) {
    const gate = deferred(), entered = deferred(); let count = 0;
    const m = fixture({ compile: () => { if (++count === index) { entered.resolve(); return gate.promise; } } });
    const prepared = m.owner.prepare(), rejection = assert.rejects(prepared, /closed/);
    await entered.promise;
    const disposed = m.owner.dispose(); assert.equal(m.owner.dispose(), disposed);
    gate.resolve(); await rejection; await disposed;
    assert.equal(m.compiles.length, index); assert.equal(m.owner.status().ready, false);
    assert.equal(m.owner.status().closed, true); assert.ok(m.owned.every(r => r.destroyed === 1));
    await assert.rejects(m.owner.prepare(), /closed/);
  }
});

test('outer allocation failure releases partial resources without opening an encoder ticket', async () => {
  for (const label of ['reconstructed-indirect-frame', 'indirect-zero-base', 'indirect-sparse-radiance', 'indirect-reconstruction-coverage']) {
    const m = fixture({ failResource: spec => spec.label === label }); await m.owner.prepare();
    assert.throws(() => m.encode(m.encoder()), /allocation failed/);
    assert.equal(m.owner.status().pendingEncoders, 0); assert.equal(m.owner.status().busySlots, 0);
    assert.equal(m.events.length, 0);
    assert.ok(outerResources(m).every(r => r.destroyed === 1));
    await m.owner.dispose(); assert.ok(m.owned.every(r => r.destroyed === 1));
  }
});
