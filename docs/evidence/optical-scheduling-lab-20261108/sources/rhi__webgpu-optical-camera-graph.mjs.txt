import { planOpticalLiveView } from '../engine/render/optical-live-plan.mjs';
import { snapshotOpticalTemporalFrame, opticalTemporalFramesCompatible } from '../engine/render/optical-temporal-frame.mjs';
import { packAperturePixelFrame } from '../engine/render/aperture-pixel-samples.mjs';
import { createExactStaticOpticalGuide } from '../shaders/webgpu/optical-static-correspondence.mjs';
import { createOpticalGuideNormalWGSL } from '../shaders/webgpu/optical-guide-normal.mjs';
import { createWebGPUApertureTransport } from './webgpu-aperture-transport.mjs';
import { createWebGPUOpticalTemporalOwner } from './webgpu-optical-temporal-owner.mjs';
import { prepareOpticalReactivePipelines, encodeOpticalReactiveSupport } from './webgpu-optical-reactive.mjs';
import { planOpticalDilation } from '../engine/render/optical-dilation-plan.mjs';
import { snapshotOpticalPhysicalDemand } from '../engine/render/optical-physical-demand.mjs';

/** Optional fixed-size single-view graph. Caller supplies freshly uploaded scene,
 * previous posed geometry and a complete CPU support plan in the SAME snapshot.
 * No ordinary renderer activation. Resize requires dispose/fence before replacing
 * this graph; the admission budget excludes borrowed scene assets and uniforms. */
export function createWebGPUOpticalCameraGraph({ device, h, params, features, sceneLayout,
  width, height, capacity = [64, 64], maxBytes, maxInFlightFrames = 3,
  admitCompile = work => work(), saveSource, inspect = false, transportPass = 'staged', bindingCache = false, fullViewPrimary = true, sparseSamples = false } = {}) {
  if (!['view', 'staged'].includes(transportPass)) throw TypeError('Optical transport pass policy required');
  if (typeof bindingCache !== 'boolean') throw TypeError('Explicit optical binding cache policy required');
  if (typeof fullViewPrimary !== 'boolean') throw TypeError('Explicit optical primary scheduling policy required');
  const plan = planOpticalLiveView({ width, height, capacity, features, sparseSamples, ...(maxBytes === undefined ? {} : { maxBytes }), maxInFlightFrames,
    storageAlignment: device?.limits?.minStorageBufferOffsetAlignment ?? 256 });
  if (!device?.queue?.onSubmittedWorkDone || !sceneLayout || typeof admitCompile !== 'function' || typeof inspect !== 'boolean') throw TypeError('Optical graph device/layout/compiler required');
  if (width > device.limits.maxTextureDimension2D || height > device.limits.maxTextureDimension2D) throw RangeError('Optical graph device extent');
  if (h?.characterVisibility?.fullBvh !== true || h?.opticalLensStateABI?.quantizedBeforeTrace !== true) throw Error('Complete optical primary contracts required');
  params = { ...params }; features = { ...features };
  const resources = new Set(), ownedBuffers = new WeakSet(), ownedTextures = new WeakSet(), slots = [], jobs = new Set(), aux = {}, stages = [];
  // Track child buffers too without exposing their private pools or changing
  // GPUBuffer identity. Native WebGPU methods/getters keep the real receiver.
  const childDevice = new Proxy(device, { get(target, key) {
    if (key === 'createBuffer') return descriptor => {
      const b = target.createBuffer(descriptor); ownedBuffers.add(b); return b;
    };
    if (key === 'createTexture') return descriptor => {
      const t = target.createTexture(descriptor); ownedTextures.add(t); return t;
    };
    const value = Reflect.get(target, key, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  let transport, temporal, pool, preparation, disposal, closed = false, requested = false, failure, pending, previousFrame, guideRead = 0;
  const live = () => { if (closed || failure) throw Error(`Optical camera graph unavailable${failure ? ': ' + failure.message : ''}`); };
  const own = r => (resources.add(r), r), buffer = (data, usage) => {
    const b = own(device.createBuffer({ size: typeof data === 'number' ? data : data.byteLength, usage }));
    ownedBuffers.add(b);
    if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data); return b;
  };
  const destroy = () => { for (const r of resources) try { r.destroy(); resources.delete(r); } catch (e) { failure ||= e; } if (!resources.size) { pool = null; slots.length = 0; } };
  device.lost?.then(() => {
    // Actual loss authorizes release even if the earlier completion fence
    // failed. Close children as well, preventing late compiler publication.
    dispose().catch(() => {});
    destroy();
  }).catch(e => { failure ||= e; });
  async function compile(id, code, layouts, entryPoint) {
    const stage = { id, state: 'compiling', milliseconds: null }; stages.push(stage); const start = performance.now();
    try {
      await admitCompile(async () => {
        if (closed || !requested) return;
        if (saveSource) await saveSource(id, code);
        const module = device.createShaderModule({ code, label: `optical-camera-${id}` });
        const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
        if (errors.length) throw Error(errors.map(m => m.message).join('\n'));
        if (closed || !requested) return;
        const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint } });
        if (!closed && requested) { aux[id] = pipeline; stage.state = 'ready'; }
      });
      if (!aux[id]) stage.state = 'cancelled';
    } catch (e) { stage.state = 'failed'; throw e; }
    finally { stage.milliseconds = performance.now() - start; }
  }
  function allocate() {
    const texture = format => own(device.createTexture({ size: [width, height], format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC }));
    const primary = ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'].map(texture);
    const colors = Object.fromEntries(['lit', 'scratch', 'temp'].map(key => [key, texture('rgba16float')]));
    const demand = own(device.createTexture({ size: [Math.ceil(width / 8), Math.ceil(height / 8)], format: 'r32uint', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }));
    device.queue.writeTexture({ texture: demand }, new Uint32Array(plan.tileMaskWords).fill(1), { bytesPerRow: Math.ceil(width / 8) * 4 }, [Math.ceil(width / 8), Math.ceil(height / 8)]);
    const uniformUsage = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    const tiles = plan.tiles.map(tile => ({ tile, tileBuffer: buffer(new Uint32Array(tile), uniformUsage) }));
    pool = { primary, colors, demand, tiles, centralTile: buffer(new Uint32Array(plan.centralTile), uniformUsage),
      ...(sparseSamples ? { physicalDemand: own(device.createTexture({ size: [Math.ceil(width / 8), Math.ceil(height / 8)], format: 'r32uint',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })) } : {}),
      guide: [texture('rgba32float'), texture('rgba32float')], normal: [texture('rgba16float'), texture('rgba16float')],
      motion: texture('rgba16float'), masks: [0, 1, 2].map(() => texture('rgba8unorm')) };
    for (let i = 0; i < maxInFlightFrames; i++) slots.push({ state: 'free', sequence: buffer(16, uniformUsage),
      reactiveFrame: buffer(32, uniformUsage), reactiveTiles: buffer(plan.tileMaskBytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST),
      reactiveSteps: Array.from({ length: plan.reactiveStepCount }, () => buffer(32, uniformUsage)) });
  }
  function prepare({ enabled = false } = {}) {
    live(); if (typeof enabled !== 'boolean') throw TypeError('Explicit optical graph demand required'); requested = enabled;
    if (!enabled) return pool || preparation ? dispose().then(() => false) : Promise.resolve(false);
    if (pool) return Promise.resolve(true); if (preparation) return preparation;
    preparation = (async () => {
      // The complete nominal payload was admitted before ANY compilation/allocation.
      transport = createWebGPUApertureTransport({ device: childDevice, h, params, features, sceneLayout, capacity: plan.capacity, maxTiles: 1, admitCompile, bindingCache,
        saveSource: saveSource ? (id, code) => saveSource(`transport-${id}`, code) : undefined });
      temporal = createWebGPUOpticalTemporalOwner({ device: childDevice, guideHistory: 'borrowed', sampling: sparseSamples ? 'sparse' : 'dense', maxInFlightFrames, maxRetainedBytes: plan.temporalBytes + maxInFlightFrames * 32, admitCompile,
        saveSource: saveSource ? (id, code) => saveSource(`temporal-${id}`, code) : undefined });
      if (!await transport.prepare({ enabled: true }) || closed) return false;
      if (!await temporal.prepare({ enabled: true }) || closed) return false;
      aux.reactive = await prepareOpticalReactivePipelines({ device, h, admitCompile, dilation: 'steps', shouldContinue: () => !closed && requested,
        saveSource: saveSource ? (id, code) => saveSource(`reactive-${id}`, code) : undefined });
      if (!aux.reactive || closed) return false;
      const uniform = binding => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } });
      aux.guideIO = device.createBindGroupLayout({ entries: ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float', 'rgba16float', 'rgba32float'].map((format, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { format, access: 'write-only' } })) });
      aux.optical = device.createBindGroupLayout({ entries: [uniform(0), { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } }] });
      aux.guideFrame = device.createBindGroupLayout({ entries: [uniform(0), uniform(1), { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }] });
      aux.normalIO = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } }, { binding: 1, visibility: GPUShaderStage.COMPUTE, storageTexture: { format: 'rgba16float', access: 'write-only' } }] });
      await compile('guide', createExactStaticOpticalGuide({ h, params }), [sceneLayout, aux.guideIO, aux.optical, aux.guideFrame], 'apertureVisibilityMain');
      await compile('normal', createOpticalGuideNormalWGSL(), [aux.normalIO], 'opticalGuideNormalMain');
      if (closed || !requested || !aux.guide || !aux.normal) return false;
      await temporal.configure({ width, height }); if (closed || !requested) return false;
      allocate(); return true;
    })().catch(e => { failure ||= e; throw e; }).finally(() => { preparation = null; });
    preparation.catch(() => {}); return preparation;
  }
  function encode({ encoder, sceneGroup, frame, sequence, guidePolicyBuffer, previousGeometryBuffer, reactivePlan, physicalDemand, fallback } = {}) {
    live(); if (!requested || !pool || pending) throw Error('Optical camera graph is not ready');
    const current = snapshotOpticalTemporalFrame(frame), compatible = opticalTemporalFramesCompatible(previousFrame ?? null, current);
    if (current.generation <= temporal.getStatus().lastSubmittedGeneration) throw RangeError('Optical submitted generations must increase');
    if (!encoder?.beginComputePass || !sceneGroup || !guidePolicyBuffer || guidePolicyBuffer.size < 16 || !(guidePolicyBuffer.usage & GPUBufferUsage.UNIFORM)
      || !previousGeometryBuffer || previousGeometryBuffer.size < 4 || !(previousGeometryBuffer.usage & GPUBufferUsage.STORAGE)
      || guidePolicyBuffer === previousGeometryBuffer || ownedBuffers.has(guidePolicyBuffer) || ownedBuffers.has(previousGeometryBuffer)) throw TypeError('Borrowed immutable scene/correspondence required; owned buffer alias');
    const sequenceData = packAperturePixelFrame({ ...sequence, enabled: true });
    if (!(reactivePlan?.frameBytes instanceof Uint8Array) || reactivePlan.frameBytes.byteLength !== 32 || !(reactivePlan.tileBytes instanceof Uint32Array) || reactivePlan.tileBytes.length !== plan.tileMaskWords) throw TypeError('Complete optical reactive plan required');
    const frameBytes = reactivePlan.frameBytes.slice(), words = new Uint32Array(frameBytes.buffer);
    if (words[0] || words[1] || words[2] !== width || words[3] !== height || words[4] >= width || words[5] >= height || words[6] > 31 || words[7] !== plan.tileMaskWords) throw RangeError('Optical reactive view mismatch');
    if (!compatible) { words[4] = 0; words[5] = 0; words[6] = (words[6] | 1) & ~16; }
    if (!sparseSamples && (physicalDemand !== undefined || fallback !== undefined)) throw TypeError('Sparse inputs require explicit sparse graph policy');
    const physical = sparseSamples ? snapshotOpticalPhysicalDemand({ width, height, tiles: plan.tiles, words: physicalDemand }) : null;
    if (sparseSamples && (typeof fallback?.createView !== 'function' || resources.has(fallback) || ownedTextures.has(fallback)
      || !['rgba16float', 'rgba32float'].includes(fallback.format) || fallback.width !== width || fallback.height !== height
      || (fallback.dimension ?? '2d') !== '2d' || (fallback.depthOrArrayLayers ?? 1) !== 1 || (fallback.sampleCount ?? 1) !== 1
      || !(fallback.usage & GPUTextureUsage.TEXTURE_BINDING))) throw TypeError('Borrowed view-local reconstructed optical fallback required');
    const workTiles = physical ? physical.indices.map(i => pool.tiles[i]) : pool.tiles;
    const demand = sparseSamples ? pool.physicalDemand : pool.demand;
    const slot = slots.find(s => s.state === 'free'); if (!slot) throw RangeError('Optical graph in-flight limit');
    slot.state = 'encoded'; const write = 1 - guideRead; let temporalTicket, state = 'encoded', presented = false;
    const discard = () => { if (state !== 'encoded') throw Error('Only unsubmitted optical frame can be discarded');
      temporalTicket?.discard(); state = 'discarded'; slot.state = 'free'; previousFrame = null; pending = null; };
    const ticket = { discard, present({ presenter, scene, focus, eyeOffsetX, postDof, postTemporal, lateRaster } = {}) {
      live();
      if (state !== 'encoded' || pending !== ticket || presented || !temporalTicket)
        throw Error('Presentation requires the current unsubmitted optical ticket');
      if (ownedTextures.has(scene) || ownedTextures.has(focus) || resources.has(scene) || resources.has(focus))
        throw TypeError('Optical presentation targets must not alias graph-owned history');
      if (typeof presenter?.encode !== 'function') throw TypeError('Optical presentation consumer required');
      presenter.encode({ encoder, sceneGroup, primary: pool.primary.slice(), radiance: temporalTicket.output,
        motion: pool.motion, scene, focus, primaryOwner: 'ray-aperture', lateRaster, eyeOffsetX, postDof, postTemporal });
      presented = true;
    }, afterSubmit(validation) {
      live(); if (state !== 'encoded' || pending !== ticket) throw Error('Optical ticket is not pending');
      const child = temporalTicket.afterSubmit(validation); state = 'submitted'; pending = null; previousFrame = current; guideRead = write; slot.state = 'submitted';
      const job = child.then(() => { slot.state = 'free'; }, e => { failure ||= e; previousFrame = null; throw e; }).finally(() => jobs.delete(job));
      jobs.add(job); job.catch(() => {}); return job;
    } }; pending = ticket;
    try {
      if (physical) device.queue.writeTexture({ texture: demand }, physical.words, { bytesPerRow: Math.ceil(width / 8) * 4 }, [Math.ceil(width / 8), Math.ceil(height / 8)]);
      device.queue.writeBuffer(slot.sequence, 0, sequenceData); device.queue.writeBuffer(slot.reactiveFrame, 0, frameBytes); device.queue.writeBuffer(slot.reactiveTiles, 0, reactivePlan.tileBytes);
      if (!(words[6] & 1)) for (const [i, [dx, dy]] of planOpticalDilation({ width, height, radiusX: words[4], radiusY: words[5] }).entries()) {
        const packet = frameBytes.slice(); new Uint32Array(packet.buffer).set([dx, dy], 4);
        device.queue.writeBuffer(slot.reactiveSteps[i], 0, packet);
      }
      let sample = pool.colors[transport.getStatus().output];
      const primaryTicket = fullViewPrimary && workTiles.length ? transport.encodePrimary({ encoder, sceneGroup, primary: pool.primary, demand,
        sequenceBuffer: slot.sequence, tileBuffer: pool.centralTile, primaryOwner: 'ray-aperture', lateRaster: false }) : undefined;
      // Each dispatch retains its own WebGPU usage scope. Keep tile-major
      // dependencies and the single record slot, without 16 pass breaks/tile.
      const transportEncoder = transportPass === 'view' && workTiles.length ? encoder.beginComputePass() : null;
      try {
        for (const work of workTiles) sample = transport.encodeSample({ encoder, ...(transportEncoder ? { pass: transportEncoder } : {}), sceneGroup, primary: pool.primary, colors: pool.colors, demand,
          sequenceBuffer: slot.sequence, ...work, ...(primaryTicket ? { primaryTicket } : {}), primaryOwner: 'ray-aperture', lateRaster: false });
      } finally { transportEncoder?.end(); }
      const bind = (layout, entries) => device.createBindGroup({ layout, entries });
      const guideIO = bind(aux.guideIO, [...pool.primary, pool.motion, pool.guide[write]].map((t, binding) => ({ binding, resource: t.createView() })));
      const optical = bind(aux.optical, [{ binding: 0, resource: { buffer: slot.sequence, size: 16 } }, { binding: 1, resource: pool.demand.createView() }]);
      const guideFrame = bind(aux.guideFrame, [pool.centralTile, guidePolicyBuffer, previousGeometryBuffer].map((buffer, binding) => ({ binding, resource: { buffer, ...(binding < 2 ? { size: 16 } : {}) } })));
      const pass = encoder.beginComputePass(); try { pass.setPipeline(aux.guide); [sceneGroup, guideIO, optical, guideFrame].forEach((g, i) => pass.setBindGroup(i, g)); pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8)); } finally { pass.end(); }
      const normal = encoder.beginComputePass(); try { normal.setPipeline(aux.normal); normal.setBindGroup(0, bind(aux.normalIO, [{ binding: 0, resource: pool.primary[0].createView() }, { binding: 1, resource: pool.normal[write].createView() }])); normal.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8)); } finally { normal.end(); }
      const reactive = encodeOpticalReactiveSupport({ device, encoder, bank: aux.reactive, plan: { frameBytes },
        inputs: { guide: pool.guide[write], material: pool.primary[1], motion: pool.motion, normal: pool.normal[write], previousGuide: pool.guide[guideRead], previousNormal: pool.normal[guideRead] },
        masks: pool.masks, frameBuffer: slot.reactiveFrame, tileBuffer: slot.reactiveTiles, stepBuffers: slot.reactiveSteps });
      temporalTicket = temporal.encode({ encoder, frame: current, inputs: { sample, guide: pool.guide[write], normal: pool.normal[write], motion: pool.motion, reactive,
        previousGuide: pool.guide[guideRead], previousNormal: pool.normal[guideRead], ...(sparseSamples ? { physicalDemand: demand, fallback } : {}) },
        supportReady: true, primaryOwner: 'ray-aperture', lateRaster: false });
      ticket.output = temporalTicket.output;
      if (inspect) ticket.inspection = Object.freeze({ sample, guide: pool.guide[write], normal: pool.normal[write], motion: pool.motion, reactive, mean: temporalTicket.mean });
      return Object.freeze(ticket);
    } catch (e) { discard(); failure ||= e; throw e; }
  }
  function dispose() {
    if (disposal) return disposal; if (pending) pending.discard(); closed = true; requested = false;
    disposal = Promise.all([Promise.resolve().then(() => device.queue.onSubmittedWorkDone()), temporal?.dispose(), transport?.dispose()]).then(() => {
      destroy(); if (resources.size) throw failure;
    }).catch(e => { failure ||= e; throw e; });
    disposal.catch(() => {}); return disposal;
  }
  return { prepare, encode, dispose, plan, reactiveDilationLimit: 16383, getStatus: () => ({ requested, closed, ready: !!pool && !closed && !failure, inFlight: jobs.size, encoded: !!pending,
    retainedBytes: (resources.size ? plan.fullViewBytes + plan.demandBytes + plan.staticTileBytes + (48 + plan.tileMaskBytes + plan.reactiveStepBytes) * maxInFlightFrames : 0)
      + (temporal?.getStatus().retainedBytes ?? 0) + (transport?.getStatus().recordBytes ?? 0),
    budgetBytes: plan.totalBytes, resources: resources.size, transportPass, fullViewPrimary, sparseSamples, temporal: temporal?.getStatus() ?? null, transport: transport?.getStatus() ?? null,
    failure: failure ? String(failure.message ?? failure) : null, stages: stages.map(s => ({ ...s })), ordinaryAccepted: false }) };
}
