import { createOpticalTemporalResolveWGSL, createOpticalTemporalDisplayWGSL } from '../shaders/webgpu/optical-temporal-resolve.mjs';
import { packOpticalTemporalSettings } from '../engine/render/optical-temporal-settings.mjs';
import { snapshotOpticalTemporalFrame, opticalTemporalFramesCompatible } from '../engine/render/optical-temporal-frame.mjs';
import { createOpticalTemporalBorrowedGuidesWGSL } from '../shaders/webgpu/optical-temporal-borrowed-guides.mjs';
import { createOpticalTemporalSparseResolveWGSL, createOpticalTemporalSparseDisplayWGSL } from '../shaders/webgpu/optical-temporal-sparse.mjs';

/** One owner per eye/view. Inputs and reactive support are caller-produced.
 * Consume the borrowed display in the SAME command buffer before afterSubmit.
 * A discarded encoder must never be submitted. Queue order protects the two
 * history sets; only immutable uniform slots need completion-fenced reuse.
 * Borrowed mode requires caller-owned guide/normal pairs kept immutable until
 * their queued readers finish. This owner never destroys borrowed textures. */
export function createWebGPUOpticalTemporalOwner({ device, maxRetainedBytes = 64 * 1024 ** 2,
  maxInFlightFrames = 3, admitCompile = work => work(), saveSource, guideHistory = 'owned', sampling = 'dense' } = {}) {
  if (!['owned', 'borrowed'].includes(guideHistory)) throw TypeError('Optical guideHistory must be owned or borrowed');
  if (!['dense', 'sparse'].includes(sampling)) throw TypeError('Optical sampling must be dense or sparse');
  const borrowed = guideHistory === 'borrowed';
  const sparse = sampling === 'sparse';
  if (!device?.queue?.onSubmittedWorkDone || typeof admitCompile !== 'function') throw TypeError('Temporal device/compiler required');
  if (!Number.isSafeInteger(maxRetainedBytes) || maxRetainedBytes < 128 || !Number.isSafeInteger(maxInFlightFrames) || maxInFlightFrames < 1 || maxInFlightFrames > 8)
    throw RangeError('Temporal memory/in-flight budget');
  const bank = {}, layouts = {}, arenas = new Set(), jobs = new Set();
  const stages = ['resolve', 'display'].map(id => ({ id, state: 'waiting', milliseconds: null }));
  let pool, pendingTicket, previous, previousGuides, compilation, disposal, changing = false, requested = false, closed = false, lost = false, failure, lastSubmittedGeneration = -1;
  const retainedBytes = () => (pool?.bytes ?? 0) + arenas.size * 32;
  const live = () => { if (closed || lost || failure) throw Error(`Temporal owner unavailable${failure ? ': ' + failure.message : ''}`); };
  const destroyAll = () => {
    const remaining = [];
    for (const r of pool?.resources ?? []) try { r.destroy(); } catch (e) { failure ||= e; remaining.push(r); }
    if (remaining.length) pool.resources = remaining; else pool = null;
    for (const a of arenas) try { a.buffer.destroy(); arenas.delete(a); } catch (e) { failure ||= e; a.state = 'quarantined'; }
    previous = null; previousGuides = null; return !pool && arenas.size === 0;
  };
  const fence = () => { try { return Promise.resolve(device.queue.onSubmittedWorkDone()); } catch (e) { return Promise.reject(e); } };
  device.lost?.then(() => { lost = true; previous = null; destroyAll(); }).catch(e => { failure ||= e; });

  function prepare({ enabled = false } = {}) {
    live(); if (typeof enabled !== 'boolean') throw TypeError('Explicit temporal demand required');
    if (changing) throw Error('Await the active temporal lifecycle transition');
    if (!enabled && pendingTicket) throw Error('Discard or submit the encoded frame before disabling');
    requested = enabled;
    if (!enabled) {
      previous = null; previousGuides = null; changing = true;
      const off = fence().then(() => { if (!destroyAll()) throw failure; return false; }, e => { failure ||= e; throw e; }).finally(() => { changing = false; });
      off.catch(() => {}); return off;
    }
    if (compilation) return compilation;
    compilation = (async () => {
      for (const stage of stages) {
        if (!requested || closed || lost) return false;
        if (bank[stage.id]) continue;
        const start = performance.now(); stage.state = 'compiling';
        try {
          await admitCompile(async () => {
            if (!requested || closed || lost) return;
            const resolve = stage.id === 'resolve', code = resolve
              ? (sparse ? createOpticalTemporalSparseResolveWGSL({ borrowed }) : borrowed ? createOpticalTemporalBorrowedGuidesWGSL() : createOpticalTemporalResolveWGSL())
              : sparse ? createOpticalTemporalSparseDisplayWGSL() : createOpticalTemporalDisplayWGSL();
            if (saveSource) await saveSource(stage.id, code);
            const module = device.createShaderModule({ label: `optical-temporal-${stage.id}`, code });
            const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
            if (errors.length) throw Error(errors.map(m => m.message).join('\n'));
            if (!requested || closed || lost) return;
            const entries = resolve ? [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 32 } },
              ...Array.from({ length: 9 }, (_, i) => ({ binding: i + 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } })),
              ...(borrowed ? [[10, 'rgba32float'], [13, 'rgba8unorm']]
                : [[10, 'rgba32float'], [11, 'rgba32float'], [12, 'rgba16float'], [13, 'rgba8unorm']])
                .map(([binding, format]) => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { format, access: 'write-only' } })),
              ...(sparse ? [{ binding: 14, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } }] : [])]
              : [0, 1].map(binding => ({ binding, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } })).concat([
                { binding: 2, visibility: GPUShaderStage.COMPUTE, storageTexture: { format: 'rgba16float', access: 'write-only' } },
                ...(sparse ? [{ binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
                  { binding: 4, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } }] : [])]);
            const layout = device.createBindGroupLayout({ entries });
            const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: {
              module, entryPoint: resolve ? 'opticalTemporalMain' : 'opticalTemporalDisplayMain' } });
            if (!requested || closed || lost) return;
            layouts[stage.id] = layout; bank[stage.id] = pipeline; stage.state = 'ready';
          });
          if (!bank[stage.id]) { stage.state = 'cancelled'; return false; }
        } catch (e) { stage.state = 'failed'; failure ||= e; throw e; }
        finally { stage.milliseconds = performance.now() - start; }
      }
      return !!bank.resolve && !!bank.display;
    })().finally(() => { compilation = null; });
    compilation.catch(() => {}); return compilation;
  }

  async function configure({ width, height } = {}) {
    live(); if (!requested || !bank.resolve || !bank.display || changing || pendingTicket) throw Error('Temporal owner is not ready for resize');
    packOpticalTemporalSettings({ width, height });
    if (width > device.limits.maxTextureDimension2D || height > device.limits.maxTextureDimension2D) throw RangeError('Temporal device extent');
    const bytes = width * height * (borrowed ? 48 : 96);
    if (bytes + maxInFlightFrames * 32 > maxRetainedBytes) throw RangeError('Temporal retained-byte budget; no implicit resolution reduction');
    if (pool?.width === width && pool?.height === height) return;
    changing = true;
    try {
      await Promise.all([...jobs]); live(); if (!requested) throw Error('Temporal resize cancelled');
      if (!destroyAll()) throw failure; const resources = [];
      try {
        const texture = format => { const t = device.createTexture({ size: [width, height], format,
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC }); resources.push(t); return t; };
        const history = Array.from({ length: 2 }, () => (borrowed ? ['rgba32float', 'rgba8unorm']
          : ['rgba32float', 'rgba32float', 'rgba16float', 'rgba8unorm']).map(texture));
        pool = { width, height, bytes, resources, history, display: texture('rgba16float'), read: 0 };
      } catch (e) {
        failure ||= e; const remaining = [];
        for (const r of resources) try { r.destroy(); } catch { remaining.push(r); }
        if (remaining.length) pool = { width, height, bytes, resources: remaining };
        throw e;
      }
    } finally { changing = false; }
  }

  function encode({ encoder, frame, inputs, supportReady, primaryOwner, lateRaster } = {}) {
    live(); if (!requested || changing || !pool || !bank.resolve || !bank.display || pendingTicket) throw Error('Temporal owner is not ready for encode');
    if (supportReady !== true || primaryOwner !== 'ray-aperture' || lateRaster !== false) throw Error('Exclusive optical primary and complete reactive support required');
    if (!encoder?.beginComputePass) throw TypeError('Temporal command encoder required');
    const current = snapshotOpticalTemporalFrame(frame);
    if (current.generation <= lastSubmittedGeneration) throw RangeError('Temporal generations must increase');
    const external = ['sample', 'guide', 'normal', 'motion', 'reactive', ...(borrowed ? ['previousGuide', 'previousNormal'] : [])].map(name => inputs?.[name]);
    const expected = [['rgba16float', 'rgba32float'], ['rgba32float'], ['rgba16float'], ['rgba16float'], ['rgba8unorm'],
      ...(borrowed ? [['rgba32float'], ['rgba16float']] : [])];
    if (new Set(external).size !== expected.length || external.some((t, i) => !t?.createView || !expected[i].includes(t.format)
      || t.width !== pool.width || t.height !== pool.height || (t.depthOrArrayLayers ?? 1) !== 1 || (t.sampleCount ?? 1) !== 1
      || (t.dimension ?? '2d') !== '2d' || !(t.usage & GPUTextureUsage.TEXTURE_BINDING) || pool.resources.includes(t)))
      throw TypeError('Distinct view-local optical input formats/extents required');
    const physicalDemand = inputs?.physicalDemand, fallback = inputs?.fallback;
    if (!sparse && (physicalDemand !== undefined || fallback !== undefined)) throw TypeError('Sparse inputs require explicit sparse sampling');
    if (sparse) {
      const extras = [physicalDemand, fallback];
      if (new Set([...external, ...extras]).size !== external.length + 2 || extras.some(t => !t?.createView
        || pool.resources.includes(t) || (t.depthOrArrayLayers ?? 1) !== 1 || (t.sampleCount ?? 1) !== 1
        || (t.dimension ?? '2d') !== '2d' || !(t.usage & GPUTextureUsage.TEXTURE_BINDING))
        || physicalDemand.format !== 'r32uint' || physicalDemand.width !== Math.ceil(pool.width / 8) || physicalDemand.height !== Math.ceil(pool.height / 8)
        || !['rgba16float', 'rgba32float'].includes(fallback.format) || fallback.width !== pool.width || fallback.height !== pool.height)
        throw TypeError('Distinct view-local physical demand and reconstructed fallback required');
    }
    const historyValid = opticalTemporalFramesCompatible(previous ?? null, current);
    if (borrowed && historyValid && (!previousGuides || external[5] !== previousGuides.guide || external[6] !== previousGuides.normal))
      throw TypeError('Borrowed previous guide/normal must match last submitted current references');
    let arena = [...arenas].find(a => a.state === 'free');
    if (!arena) {
      if (arenas.size >= maxInFlightFrames || retainedBytes() + 32 > maxRetainedBytes) throw RangeError('Temporal in-flight uniform budget');
      arena = { buffer: device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), state: 'free' }; arenas.add(arena);
    }
    const packet = packOpticalTemporalSettings({ width: pool.width, height: pool.height, historyValid });
    if (!historyValid) previousGuides = null;
    arena.state = 'encoded'; const previousSet = pool.history[pool.read], nextSet = pool.history[1 - pool.read];
    const ticketPool = pool; let state = 'encoded';
    const discard = () => {
      if (state !== 'encoded') throw Error('Only an unsubmitted temporal ticket can be discarded');
      state = 'discarded'; arena.state = 'free'; pendingTicket = null; previous = null; previousGuides = null;
    };
    const ticket = { output: pool.display, mean: nextSet[0], historyValid, packet: packet.slice(),
      discard,
      afterSubmit(validation) {
        live(); if (state !== 'encoded' || pendingTicket !== ticket || typeof validation?.then !== 'function') throw Error('Encoded ticket and explicit submission validation required');
        state = 'submitted'; pendingTicket = null; arena.state = 'submitted'; previous = current; lastSubmittedGeneration = current.generation; ticketPool.read = 1 - ticketPool.read;
        if (borrowed) previousGuides = { guide: external[1], normal: external[2] };
        const job = Promise.all([fence(), validation]).then(([, error]) => {
          if (error) throw error;
          arena.state = 'free';
        }).catch(e => { failure ||= e; previous = null; previousGuides = null; throw e; }).finally(() => jobs.delete(job));
        jobs.add(job); job.catch(() => {}); return job;
      } };
    pendingTicket = ticket;
    try {
      device.queue.writeBuffer(arena.buffer, 0, packet);
      const textures = borrowed
        ? [...external.slice(0, 5), previousSet[0], external[5], external[6], previousSet[1], nextSet[0]]
        : [...external, ...previousSet, ...nextSet];
      const bind = device.createBindGroup({ layout: layouts.resolve, entries: [{ binding: 0, resource: { buffer: arena.buffer } },
        ...textures.map((t, i) => ({ binding: i + 1, resource: t.createView() })),
        ...(borrowed ? [{ binding: 13, resource: nextSet[1].createView() }] : []),
        ...(sparse ? [{ binding: 14, resource: physicalDemand.createView() }] : [])] });
      const display = device.createBindGroup({ layout: layouts.display, entries: [nextSet[0], external[0], pool.display, ...(sparse ? [fallback, physicalDemand] : [])]
        .map((t, binding) => ({ binding, resource: t.createView() })) });
      for (const [id, group] of [['resolve', bind], ['display', display]]) {
        const pass = encoder.beginComputePass(); try { pass.setPipeline(bank[id]); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(pool.width / 8), Math.ceil(pool.height / 8)); } finally { pass.end(); }
      }
      return ticket;
    } catch (e) { discard(); failure ||= e; throw e; }
  }

  function dispose() {
    if (disposal) return disposal;
    if (pendingTicket) pendingTicket.discard();
    closed = true; requested = false; previous = null; previousGuides = null;
    disposal = fence().then(() => { if (!destroyAll()) throw failure; }, e => { failure ||= e; throw e; }); disposal.catch(() => {}); return disposal;
  }
  return { prepare, configure, encode, dispose, getStatus: () => ({ requested, closed, lost, changing, guideHistory, sampling,
    ready: !!bank.resolve && !!bank.display, retainedBytes: retainedBytes(), maxRetainedBytes,
    inFlight: jobs.size, encoded: !!pendingTicket, previousGeneration: previous?.generation ?? null, lastSubmittedGeneration,
    size: pool ? [pool.width, pool.height] : null, failure: failure ? String(failure.message ?? failure) : null,
    ordinaryAccepted: false, stages: stages.map(s => ({ ...s })) }) };
}
