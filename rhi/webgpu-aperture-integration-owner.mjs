import { packApertureIntegrationFrame } from '../engine/render/aperture-integration-frame.mjs';
import { createGpuBufferRetirement } from './gpu-buffer-retirement.mjs';

/** Optional tile-local integration only; callers own radiance production and queue submission. */
export function createWebGPUApertureIntegrationOwner({ device, shaderFactories, capacity = [128, 128],
  maxPacketsPerFrame = 4096, maxTilesPerFrame = 256, maxSamplesPerTile = 64,
  maxInFlightFrames = 3, maxRetainedBytes = 4 * 1024 ** 2, admitCompile = work => work() } = {}) {
  if (!device?.queue || typeof admitCompile !== 'function') throw TypeError('Optical integration requires device/compiler admission');
  if (!Array.isArray(capacity) || capacity.length !== 2 || ![0, 1].every(i => Object.hasOwn(capacity, i))
      || !capacity.every(v => Number.isSafeInteger(v) && v > 0 && v <= (device.limits?.maxTextureDimension2D ?? 65535)))
    throw RangeError('Invalid optical tile capacity');
  for (const n of [maxPacketsPerFrame, maxTilesPerFrame, maxSamplesPerTile, maxInFlightFrames, maxRetainedBytes])
    if (!Number.isSafeInteger(n) || n < 1) throw RangeError('Invalid optical ownership budget');
  if (maxSamplesPerTile > 4096) throw RangeError('Optical sample limit exceeds shader contract');
  capacity = [...capacity];
  const maskSize = capacity.map(v => Math.ceil(v / 8));
  const stride = Math.ceil(48 / (device.limits?.minUniformBufferOffsetAlignment ?? 256))
    * (device.limits?.minUniformBufferOffsetAlignment ?? 256);
  const arenaBytes = stride * maxPacketsPerFrame;
  const poolBytes = capacity[0] * capacity[1] * 32 + maskSize[0] * maskSize[1] * 4;
  if (![arenaBytes, poolBytes].every(Number.isSafeInteger) || arenaBytes > (device.limits?.maxBufferSize ?? 2 ** 32))
    throw RangeError('Optical uniform arena exceeds device limits');
  const retirement = createGpuBufferRetirement(device), arenas = new Set(), jobs = new Set();
  const stages = ['accumulate', 'resolve'].map(id => ({ id, state: 'waiting', milliseconds: null }));
  const bank = {}, layouts = {};
  let frame = null, pool = null, requested = false, closed = false, lost = false, failure = null;
  let compilation = null, disposal = null, lastSubmittedGeneration = -1;
  const retained = () => (pool ? poolBytes : 0) + arenas.size * arenaBytes;
  const destroyPool = () => {
    if (!pool) return;
    for (const resource of pool.resources) try { resource.destroy(); } catch (error) { failure ||= error; }
    pool = null;
  };
  const live = () => {
    if (closed || lost || failure) throw Error(`Optical owner unavailable${failure ? ': ' + failure.message : ''}`);
    retirement.assertLive();
  };
  device.lost?.then(() => {
    lost = true;
    if (!arenas.size) { destroyPool(); return; }
    retirement.dispose().catch(error => { failure ||= error; }).finally(() => { arenas.clear(); destroyPool(); });
  }).catch(error => { failure ||= error; });

  function prepare({ enabled = false } = {}) {
    live(); if (typeof enabled !== 'boolean') throw TypeError('Optical demand must be boolean'); requested = enabled;
    if (!enabled) return Promise.resolve(false);
    if (compilation) return compilation;
    compilation = (async () => {
      for (const stage of stages) {
        if (closed || lost || !requested) { stage.state = 'cancelled'; return false; }
        if (bank[stage.id]) { stage.state = 'ready'; continue; }
        const started = performance.now(); stage.state = 'compiling';
        try {
          await admitCompile(async () => {
            if (closed || lost || !requested) { stage.state = 'cancelled'; return; }
            const factory = shaderFactories?.[stage.id];
            if (typeof factory !== 'function') throw TypeError(`Missing optical ${stage.id} factory`);
            const module = device.createShaderModule({ label: `aperture-${stage.id}`, code: factory() });
            const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
            if (errors.length) throw Error(errors.map(e => e.message).join('\n'));
            if (closed || lost || !requested) { stage.state = 'cancelled'; return; }
            const layout = device.createBindGroupLayout({ entries: [
              { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 48, hasDynamicOffset: true } },
              { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float' } },
              { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } },
              { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
              { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only',
                format: stage.id === 'accumulate' ? 'rgba32float' : 'rgba16float' } },
            ] });
            const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
              compute: { module, entryPoint: stage.id === 'accumulate' ? 'apertureAccumulateMain' : 'apertureResolveMain' } });
            if (closed || lost) { stage.state = 'cancelled'; return; }
            bank[stage.id] = pipeline;
            layouts[stage.id] = layout; stage.state = 'ready';
          });
        } catch (error) { stage.state = 'failed'; failure ||= error; throw error; }
        finally { stage.milliseconds = performance.now() - started; }
      }
      return !!bank.accumulate && !!bank.resolve;
    })().finally(() => { compilation = null; });
    // The caller may stop observing preparation when leaving a scene.
    compilation.catch(() => {});
    return compilation;
  }
  function resources() {
    const needsArena = !frame.arena && ![...arenas].some(a => a.state === 'free');
    if (needsArena && arenas.size >= maxInFlightFrames) throw RangeError('Optical in-flight arena limit');
    if (retained() + (pool ? 0 : poolBytes) + (needsArena ? arenaBytes : 0) > maxRetainedBytes)
      throw RangeError('Optical retained-byte budget');
    if (!pool) {
      const resources = [];
      try {
        const means = [0, 1].map(() => {
          const t = device.createTexture({ label: 'aperture-mean-pool', size: capacity, format: 'rgba32float',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING }); resources.push(t); return t;
        });
        const demand = device.createTexture({ label: 'aperture-cropped-demand', size: maskSize, format: 'r32uint',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }); resources.push(demand);
        pool = { means, demand, resources };
      } catch (error) { for (const r of resources) r.destroy(); throw error; }
    }
    if (!frame.arena) {
      let arena = [...arenas].find(a => a.state === 'free');
      if (!arena) {
        const buffer = retirement.own(device.createBuffer({ label: 'aperture-frame-uniform-arena', size: arenaBytes,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
        arena = { buffer, staging: new Uint8Array(arenaBytes), state: 'free' }; arenas.add(arena);
      }
      arena.state = 'active'; frame.arena = arena; frame.bytes = arena.staging;
    }
  }
  function beginFrame({ encoder, generation } = {}) {
    live(); if (frame) throw Error('Optical frame already open');
    if (!encoder?.beginComputePass || !encoder?.copyTextureToTexture || !Number.isSafeInteger(generation)
        || generation < 0 || generation <= lastSubmittedGeneration) throw TypeError('Require fresh optical generation and encoder');
    frame = { encoder, generation, arena: null, bytes: null, used: 0, reserved: 0, sealed: false,
      active: null, tiles: [], keys: new Set(), groups: new Map(), views: new WeakMap(), groupsCreated: 0, error: null };
  }
  const encoding = () => { live(); if (!frame || frame.sealed || frame.error) throw Error('Optical frame is not open for encoding'); };
  const texture = (t, format, usage) => {
    if (!t?.createView || t.format !== format || !(t.usage & usage) || (t.dimension ?? '2d') !== '2d'
        || (t.depthOrArrayLayers ?? 1) !== 1 || (t.sampleCount ?? 1) !== 1) throw TypeError('Optical external texture contract');
  };
  function beginTile({ enabled = false, key, original, target, demand, viewRect, inputRect, outputRect, sampleCount } = {}) {
    encoding(); if (enabled !== true || !requested || !bank.accumulate || !bank.resolve) return null;
    if (frame.active) throw Error('Finish the active optical tile first');
    if (!(typeof key === 'string' && key.length) || frame.keys.has(key)) throw TypeError('Optical tile key missing or duplicated');
    texture(original, 'rgba16float', GPUTextureUsage.TEXTURE_BINDING);
    texture(target, 'rgba16float', GPUTextureUsage.STORAGE_BINDING);
    texture(demand, 'r32uint', GPUTextureUsage.COPY_SRC);
    if (original === target) throw TypeError('Optical original/output alias');
    const plan = { sourceSize: [original.width, original.height], targetSize: [target.width, target.height],
      inputRect: [...inputRect], outputRect: [...outputRect], sampleCount, enabled: true };
    packApertureIntegrationFrame(plan);
    packApertureIntegrationFrame({ ...plan, inputRect: viewRect, outputRect: [0, 0, viewRect?.[2], viewRect?.[3]],
      targetSize: [original.width, original.height] });
    const origin = plan.inputRect.slice(0, 2).map((n, i) => n - viewRect[i]);
    if (origin.some((n, i) => n < 0 || n % 8 !== 0 || n + plan.inputRect[i + 2] > viewRect[i + 2])
        || demand.width !== Math.ceil(viewRect[2] / 8) || demand.height !== Math.ceil(viewRect[3] / 8)
        || plan.inputRect.slice(2).some((n, i) => n > capacity[i])) throw RangeError('Optical tile/mask extent or alignment');
    if (sampleCount > maxSamplesPerTile || frame.tiles.length >= maxTilesPerFrame
        || frame.reserved + sampleCount + 1 > maxPacketsPerFrame) throw RangeError('Optical per-frame sequence budget');
    const r = plan.outputRect;
    if (frame.tiles.some(t => t.target === target && r[0] < t.outputRect[0] + t.outputRect[2]
        && t.outputRect[0] < r[0] + r[2] && r[1] < t.outputRect[1] + t.outputRect[3]
        && t.outputRect[1] < r[1] + r[3])) throw RangeError('Overlapping optical output tiles');
    resources();
    const tile = { token: Object.freeze({ generation: frame.generation, key }), plan, original, target,
      outputRect: r, next: 0, current: 0 };
    try {
      frame.encoder.copyTextureToTexture({ texture: demand, origin: [origin[0] / 8, origin[1] / 8, 0] },
        { texture: pool.demand }, [...plan.inputRect.slice(2).map(n => Math.ceil(n / 8)), 1]);
    } catch (error) { frame.error = error; throw error; }
    frame.reserved += sampleCount + 1; frame.keys.add(key); frame.tiles.push(tile); frame.active = tile;
    return tile.token;
  }
  const active = token => {
    encoding(); if (!frame.active || frame.active.token !== token) throw Error('Stale or inactive optical tile token'); return frame.active;
  };
  function dispatch(id, tile, source, meanIn, target, sampleIndex) {
    const packet = packApertureIntegrationFrame({ ...tile.plan, sampleIndex });
    const offset = frame.used * stride;
    frame.bytes.set(packet, offset);
    let bySource = frame.groups.get(id);
    if (!bySource) frame.groups.set(id, bySource = new WeakMap());
    let byTarget = bySource.get(source);
    if (!byTarget) bySource.set(source, byTarget = new WeakMap());
    let byMean = byTarget.get(target);
    if (!byMean) byTarget.set(target, byMean = new WeakMap());
    let group = byMean.get(meanIn);
    if (!group) {
      const view = t => {
        let v = frame.views.get(t);
        if (!v) frame.views.set(t, v = t.createView({ baseMipLevel: 0, mipLevelCount: 1 }));
        return v;
      };
      group = device.createBindGroup({ layout: layouts[id], entries: [
        { binding: 0, resource: { buffer: frame.arena.buffer, offset: 0, size: 48 } },
        { binding: 1, resource: view(source) }, { binding: 2, resource: view(meanIn) },
        { binding: 3, resource: view(pool.demand) }, { binding: 4, resource: view(target) },
      ] });
      byMean.set(meanIn, group); frame.groupsCreated++;
    }
    let pass;
    try {
      pass = frame.encoder.beginComputePass({ label: `aperture-${id}` });
      pass.setPipeline(bank[id]); pass.setBindGroup(0, group, [offset]);
      pass.dispatchWorkgroups(...tile.plan.inputRect.slice(2).map(n => Math.ceil(n / 8)));
    } catch (error) { frame.error = error; throw error; }
    finally { try { pass?.end(); } catch (error) { frame.error = error; throw error; } }
    frame.used++;
  }
  function accumulate({ tile: token, sample, sampleIndex } = {}) {
    const tile = active(token);
    if (sampleIndex !== tile.next || tile.next >= tile.plan.sampleCount) throw RangeError('Optical sample order/duplicate');
    texture(sample, 'rgba16float', GPUTextureUsage.TEXTURE_BINDING);
    if (sample.width !== tile.original.width || sample.height !== tile.original.height || sample === tile.target)
      throw TypeError('Optical sample shape/alias');
    dispatch('accumulate', tile, sample, pool.means[tile.current], pool.means[1 - tile.current], sampleIndex);
    tile.current = 1 - tile.current; tile.next++;
  }
  function resolveTile(token) {
    const tile = active(token);
    if (tile.next !== tile.plan.sampleCount) throw Error('Optical tile samples incomplete');
    dispatch('resolve', tile, tile.original, pool.means[tile.current], tile.target, tile.plan.sampleCount - 1);
    frame.active = null;
  }
  function sealFrame() {
    encoding(); if (frame.active) throw Error('Optical tile samples incomplete');
    try { if (frame.used) device.queue.writeBuffer(frame.arena.buffer, 0, frame.bytes.subarray(0, frame.used * stride)); }
    catch (error) { frame.error = error; throw error; }
    frame.sealed = true; return frame.used > 0;
  }
  function afterSubmit() {
    live(); if (!frame?.sealed || frame.error) throw Error('Seal optical frame before acknowledging submission');
    const arena = frame.arena; lastSubmittedGeneration = frame.generation; frame = null;
    if (arena) {
      arena.state = 'pending';
      const job = retirement.completion().then(() => { arena.state = 'free'; }, error => {
        failure ||= error; arena.state = 'quarantine';
      }).finally(() => jobs.delete(job)); jobs.add(job);
    }
  }
  function discardFrame() {
    if (!frame) throw Error('Optical frame not open');
    // Caller must abandon the encoder. Reuse is safe after queued writes because
    // no abandoned command may later read that arena.
    if (frame.arena) frame.arena.state = 'free'; frame = null;
  }
  function dispose() {
    if (disposal) return disposal;
    if (frame) throw Error('Submit or discard optical frame before disposal');
    closed = true; requested = false;
    disposal = (async () => {
      // Pipeline creation cannot be cancelled, but an unused pending compiler
      // is not a reason to delay scene teardown. Late completion is gated above.
      await Promise.allSettled([...jobs]);
      try { if (arenas.size) await retirement.dispose(); } catch (error) {
        failure ||= error; for (const arena of arenas) arena.state = 'quarantine'; throw error;
      }
      arenas.clear(); destroyPool();
      for (const id of Object.keys(bank)) delete bank[id];
      if (failure) throw failure;
    })();
    return disposal;
  }
  return { prepare, beginFrame, beginTile, accumulate, resolveTile, sealFrame, afterSubmit, discardFrame, dispose,
    getStatus: () => ({ ready: !!bank.accumulate && !!bank.resolve && !closed && !lost && !failure,
      requested, closed, lost, frameOpen: !!frame, frameSealed: !!frame?.sealed, lastSubmittedGeneration,
      retainedBytes: retained(), cpuStagingBytes: arenas.size * arenaBytes, arenaBytes, poolBytes, arenas: arenas.size,
      pendingArenas: [...arenas].filter(a => a.state === 'pending').length,
      quarantinedArenas: [...arenas].filter(a => a.state === 'quarantine').length,
      encodedTiles: frame?.tiles.length ?? 0, encodedPackets: frame?.used ?? 0, encodedGroups: frame?.groupsCreated ?? 0,
      failure: failure ? String(failure.message ?? failure) : null, stages: stages.map(s => ({ ...s })) }) };
}
