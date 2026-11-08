import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';
import { createGpuBufferRetirement } from './gpu-buffer-retirement.mjs';

/** Reusable bounded continuation storage. Caller owns immutable scene/sample/tile
 * packets, full-view targets, submission and exclusive primary visibility.
 * Optional encode pass is borrowed: it is never begun or ended by this owner. */
export function createWebGPUApertureTransport({ device, h, params, features, sceneLayout,
  capacity = [64, 64], maxTiles = 1, maxRecordBytes = 32 * 1024 ** 2, admitCompile = work => work(), saveSource, bindingCache = false } = {}) {
  if (typeof bindingCache !== 'boolean') throw TypeError('Optical bindingCache must be boolean');
  if (!device?.queue || !sceneLayout || typeof admitCompile !== 'function') throw TypeError('Optical transport device/layout/compiler required');
  if (!Array.isArray(capacity) || capacity.length !== 2 || ![0, 1].every(i => Object.hasOwn(capacity, i)) || !capacity.every(n => Number.isSafeInteger(n) && n > 0 && n <= 128)
      || !Number.isSafeInteger(maxTiles) || maxTiles < 1 || maxTiles > 16
      || !Number.isSafeInteger(maxRecordBytes) || maxRecordBytes <= 0) throw RangeError('Invalid optical continuation budget');
  params = { ...params }; features = { ...features }; capacity = [...capacity];
  const retirement = createGpuBufferRetirement(device), bank = new Map(), layouts = {}, records = new Map(), stageRecords = new Map(), stages = [];
  const tileBindings = new Map(), tileCacheLimit = Math.max(1, Math.floor(256 / maxTiles)); let ioBinding, opticalBinding;
  const hits = { io: 0, optical: 0, tile: 0, records: 0 }, misses = { io: 0, optical: 0, tile: 0, records: 0 };
  const clearBindings = () => { ioBinding = undefined; opticalBinding = undefined; tileBindings.clear(); };
  let graph, pending, closed = false, requested = false, ready = false, recordBytes = 0, disposal, failure, primaryState;
  const live = () => {
    retirement.assertLive(); if (closed) throw Error('Optical transport disposed');
    if (failure) throw Error(`Optical transport failed: ${failure.message ?? failure}`);
  };
  const opticalEntries = () => [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'uint' } },
  ];
  function initialize() {
    const candidate = createApertureTransportGraph({ h, params, features });
    const sizes = candidate.roles.map(role => {
      const size = role.graph.manifest.bytesPerPixel * capacity[0] * capacity[1], alignment = device.limits.minStorageBufferOffsetAlignment ?? 256;
      return { id: role.id, size, stride: Math.ceil(size / alignment) * alignment };
    });
    const needed = sizes.reduce((n, r) => n + r.stride * maxTiles, 0);
    if (needed > maxRecordBytes || sizes.some(r => r.size > device.limits.maxStorageBufferBindingSize || r.stride * maxTiles > (device.limits.maxBufferSize ?? 2 ** 32)))
      throw RangeError('Optical continuation memory budget');
    graph = candidate;
    for (const r of sizes) stageRecords.set(r.id, r);
    const storage = (binding, format, access) => ({ binding, visibility: GPUShaderStage.COMPUTE, storageTexture: { format, access } });
    const hits = access => ['rgba32float', 'rgba16float', 'rgba16float', 'rgba16float'].map((format, binding) => storage(binding, format, access));
    layouts.primary = device.createBindGroupLayout({ entries: hits('write-only') });
    layouts.direct = device.createBindGroupLayout({ entries: [...hits('read-only'), storage(4, 'rgba16float', 'write-only')] });
    layouts.specular = device.createBindGroupLayout({ entries: [...hits('read-only'), storage(4, 'rgba16float', 'read-only'), storage(8, 'rgba16float', 'read-only'), storage(9, 'rgba16float', 'write-only')] });
    layouts.glossy = device.createBindGroupLayout({ entries: [...hits('read-only'), storage(8, 'rgba16float', 'write-only'), storage(9, 'rgba16float', 'read-only')] });
    layouts.base = device.createBindGroupLayout({ entries: [storage(0, 'rgba32float', 'read-only'), storage(4, 'rgba16float', 'read-only'), storage(8, 'rgba16float', 'write-only')] });
    layouts.optical = device.createBindGroupLayout({ entries: opticalEntries() });
    layouts.tile = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } }] });
    for (const access of ['read', 'read_write']) layouts[access] = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: access === 'read' ? 'read-only-storage' : 'storage' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 16 } },
    ] });
    stages.push({ id: 'primary', source: graph.primary, entryPoint: 'apertureVisibilityMain', io: 'primary', bindings: [layouts.optical, layouts.tile] },
      { id: 'center', source: graph.centerPrimary, entryPoint: 'apertureVisibilityMain', io: 'primary', bindings: [layouts.optical, layouts.tile] });
    for (const role of graph.roles) {
      for (const [i, name] of role.graph.manifest.stages.entries()) {
        const source = role.graph.files[name], access = new RegExp(`var<storage,\\s*read> ${role.id}StageRecords`).test(source) ? 'read' : 'read_write';
        const phase = role.graph.manifest.stageOrder[i];
        stages.push({ id: `${role.id}:${name}`, source, entryPoint: role.entryPoint, io: role.io, role: role.id, access,
          z: role.graph.manifest.dispatchWorkgroupsZ?.[phase] ?? 1, bindings: [layouts[access], layouts.optical] });
      }
    }
    if (graph.base) stages.push({ id: 'base', source: graph.base, entryPoint: 'apertureBaseHdrMain', io: 'base', bindings: [layouts.tile, layouts.optical] });
    for (const stage of stages) { stage.state = 'waiting'; stage.milliseconds = null; }
  }
  function prepare({ enabled = false } = {}) {
    live(); if (typeof enabled !== 'boolean') throw TypeError('Optical demand must be boolean'); requested = enabled;
    if (!enabled) { primaryState = undefined; return Promise.resolve(false); }
    if (ready) return Promise.resolve(true); if (pending) return pending;
    pending = (async () => {
      if (!graph) initialize();
      for (const stage of stages) {
        if (!requested || closed) return false; if (bank.has(stage.id)) continue;
        const start = performance.now(); stage.state = 'compiling';
        try {
          await admitCompile(async () => {
            if (!requested || closed) return;
            if (saveSource) await saveSource(stage.id.replaceAll(':', '-'), stage.source);
            const module = device.createShaderModule({ label: stage.id, code: stage.source });
            const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
            if (errors.length) throw Error(errors.map(e => e.message).join('\n'));
            if (!requested || closed) return;
            const pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, layouts[stage.io], ...stage.bindings] }), compute: { module, entryPoint: stage.entryPoint } });
            if (closed) return; bank.set(stage.id, pipeline); stage.state = 'ready';
          });
        } catch (error) { stage.state = 'failed'; throw error; }
        finally { stage.milliseconds = performance.now() - start; }
      }
      if (!requested || closed) return false;
      for (const role of graph.roles) if (!records.has(role.id)) {
        const size = stageRecords.get(role.id).stride * maxTiles;
        records.set(role.id, retirement.own(device.createBuffer({ size, usage: GPUBufferUsage.STORAGE, label: `optical-${role.id}-tile-records` }))); recordBytes += size;
      }
      ready = true; return true;
    })().catch(error => { failure ||= error; ready = false; throw error; }).finally(() => { pending = null; });
    pending.catch(() => {}); return pending;
  }
  /** One full-view visibility dispatch, independent of continuation capacity.
   * tileBuffer must contain immutable [0,0,width,height]. The token attests only
   * this owner's CPU command order/identities, never GPU packet contents. */
  function encodePrimary({ encoder, sceneGroup, primary, demand, sequenceBuffer, tileBuffer,
    center = false, primaryOwner, lateRaster } = {}) {
    live(); if (!ready || !requested) throw Error('Optical transport is not requested and ready');
    primaryState = undefined;
    if (primaryOwner !== 'ray-aperture' || lateRaster !== false) throw Error('Exclusive optical primary required');
    if (typeof encoder?.beginComputePass !== 'function' || !sceneGroup || typeof center !== 'boolean'
      || !Array.isArray(primary) || primary.length !== 4 || ![0, 1, 2, 3].every(i => Object.hasOwn(primary, i)))
      throw TypeError('Full-view optical primary resources required');
    const width = primary[0]?.width, height = primary[0]?.height;
    if (![width, height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 16384) || width * height > 4 * 1024 ** 2
      || width > device.limits.maxTextureDimension2D || height > device.limits.maxTextureDimension2D)
      throw RangeError('Full-view optical primary extent');
    if (new Set(primary).size !== 4 || primary.some((t, i) => typeof t?.createView !== 'function' || t.width !== width || t.height !== height
      || t.format !== (i === 0 ? 'rgba32float' : 'rgba16float') || !(t.usage & GPUTextureUsage.STORAGE_BINDING)
      || (t.dimension ?? '2d') !== '2d' || (t.depthOrArrayLayers ?? 1) !== 1 || (t.sampleCount ?? 1) !== 1))
      throw TypeError('Distinct full-view optical primary targets required');
    if (typeof demand?.createView !== 'function' || demand.format !== 'r32uint' || demand.width !== Math.ceil(width / 8) || demand.height !== Math.ceil(height / 8)
      || !(demand.usage & GPUTextureUsage.TEXTURE_BINDING) || (demand.dimension ?? '2d') !== '2d'
      || (demand.depthOrArrayLayers ?? 1) !== 1 || (demand.sampleCount ?? 1) !== 1) throw TypeError('Full-view optical demand required');
    if (sequenceBuffer === tileBuffer || [sequenceBuffer, tileBuffer].some(b => !b || !Number.isSafeInteger(b.size) || b.size < 16 || !(b.usage & GPUBufferUsage.UNIFORM)))
      throw TypeError('Distinct borrowed immutable optical primary packets required');
    const io = device.createBindGroup({ layout: layouts.primary, entries: primary.map((t, binding) => ({ binding, resource: t.createView() })) });
    const optical = device.createBindGroup({ layout: layouts.optical, entries: [{ binding: 0, resource: { buffer: sequenceBuffer, size: 16 } },
      { binding: 1, resource: demand.createView() }] });
    const tiled = device.createBindGroup({ layout: layouts.tile, entries: [{ binding: 0, resource: { buffer: tileBuffer, size: 16 } }] });
    const pass = encoder.beginComputePass();
    try {
      pass.setPipeline(bank.get(center ? 'center' : 'primary')); pass.setBindGroup(0, sceneGroup);
      pass.setBindGroup(1, io); pass.setBindGroup(2, optical); pass.setBindGroup(3, tiled);
      pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8), 1);
    } finally { pass.end(); }
    const ticket = Object.freeze({});
    primaryState = { ticket, encoder, sceneGroup, primary: primary.slice(), demand, sequenceBuffer, center };
    return ticket;
  }
  function encodeBatchSample({ encoder, pass, sceneGroup, primary, colors, demand, sequenceBuffer, tiles, primaryTicket,
    center = false, primaryOwner, lateRaster } = {}) {
    live(); if (!ready || !requested) throw Error('Optical transport is not requested and ready');
    if (primaryOwner !== 'ray-aperture' || lateRaster !== false) throw Error('Exclusive optical primary required');
    if (pass !== undefined && (!pass || !['setPipeline', 'setBindGroup', 'dispatchWorkgroups'].every(key => typeof pass[key] === 'function')))
      throw TypeError('Borrowed optical compute pass required');
    if ((pass === undefined && typeof encoder?.beginComputePass !== 'function') || !sceneGroup || !Array.isArray(primary) || primary.length !== 4 || typeof center !== 'boolean') throw TypeError('Optical sample resources required');
    if (!Array.isArray(tiles) || tiles.length < 1 || tiles.length > maxTiles || !Array.from({ length: tiles.length }, (_, i) => Object.hasOwn(tiles, i)).every(Boolean)) throw RangeError('Optical tile slot limit');
    const [width, height] = [primary[0].width, primary[0].height];
    for (const [i, work] of tiles.entries()) {
      const tile = work?.tile;
      if (!Array.isArray(tile) || tile.length !== 4 || ![0, 1, 2, 3].every(i => Object.hasOwn(tile, i)) || !tile.every(Number.isSafeInteger) || tile[0] < 0 || tile[1] < 0 || tile[2] < 1 || tile[3] < 1
          || tile[2] > capacity[0] || tile[3] > capacity[1]) throw RangeError('Optical tile capacity');
      if (tile[0] + tile[2] > width || tile[1] + tile[3] > height) throw RangeError('Optical tile bounds');
      if (tiles.slice(0, i).some(({ tile: b }) => tile[0] < b[0] + b[2] && b[0] < tile[0] + tile[2] && tile[1] < b[1] + b[3] && b[1] < tile[1] + tile[3])) throw RangeError('Overlapping optical tiles');
    }
    const all = [...primary, colors?.lit, colors?.scratch, colors?.temp];
    if (new Set(all).size !== 7 || all.some((t, i) => !t?.createView || t.width !== width || t.height !== height || t.format !== (i === 0 ? 'rgba32float' : 'rgba16float') || !(t.usage & GPUTextureUsage.STORAGE_BINDING)))
      throw TypeError('Distinct full-view optical targets required');
    if (!demand?.createView || demand.format !== 'r32uint' || demand.width !== Math.ceil(width / 8) || demand.height !== Math.ceil(height / 8)
        || !(demand.usage & GPUTextureUsage.TEXTURE_BINDING)) throw TypeError('Full-view optical demand required');
    for (const b of [sequenceBuffer, ...tiles.map(t => t.tileBuffer)]) if (!b || b.size < 16 || !(b.usage & GPUBufferUsage.UNIFORM)) throw TypeError('Borrowed immutable optical packet required');
    if (primaryTicket !== undefined) {
      if (!primaryState || primaryTicket !== primaryState.ticket || encoder !== primaryState.encoder || sceneGroup !== primaryState.sceneGroup
        || demand !== primaryState.demand || sequenceBuffer !== primaryState.sequenceBuffer || center !== primaryState.center
        || !primary.every((t, i) => t === primaryState.primary[i])) throw Error('Invalid or stale optical primary ticket identities/order');
    } else primaryState = undefined;
    // All borrowed resource/packet validation above runs even on cache hits.
    let optical;
    if (bindingCache && opticalBinding?.sequenceBuffer === sequenceBuffer && opticalBinding.demand === demand) {
      hits.optical++; optical = opticalBinding.group;
    } else {
      optical = device.createBindGroup({ layout: layouts.optical, entries: [{ binding: 0, resource: { buffer: sequenceBuffer, size: 16 } }, { binding: 1, resource: demand.createView() }] });
      if (bindingCache) { misses.optical++; opticalBinding = { sequenceBuffer, demand, group: optical }; }
    }
    const tileEntries = tiles.map(({ tileBuffer }) => {
      if (bindingCache && tileBindings.has(tileBuffer)) {
        const entry = tileBindings.get(tileBuffer); hits.tile++;
        tileBindings.delete(tileBuffer); tileBindings.set(tileBuffer, entry); return entry;
      }
      const entry = { group: device.createBindGroup({ layout: layouts.tile, entries: [{ binding: 0, resource: { buffer: tileBuffer, size: 16 } }] }), records: new Map() };
      if (bindingCache) {
        misses.tile++; tileBindings.set(tileBuffer, entry);
        if (tileBindings.size > tileCacheLimit) tileBindings.delete(tileBindings.keys().next().value);
      }
      return entry;
    });
    let io;
    if (bindingCache && ioBinding && all.every((t, i) => t === ioBinding.textures[i])) {
      hits.io++; io = ioBinding.groups;
    } else {
      const views = primary.map((t, binding) => ({ binding, resource: t.createView() }));
      const group = (name, entries) => device.createBindGroup({ layout: layouts[name], entries });
      io = { primary: group('primary', views), direct: group('direct', [...views, { binding: 4, resource: colors.lit.createView() }]),
        specular: group('specular', [...views, { binding: 4, resource: colors.lit.createView() }, { binding: 8, resource: colors.scratch.createView() }, { binding: 9, resource: colors.temp.createView() }]),
        glossy: group('glossy', [...views, { binding: 8, resource: colors.scratch.createView() }, { binding: 9, resource: colors.temp.createView() }]),
        base: group('base', [{ binding: 0, resource: primary[0].createView() }, { binding: 4, resource: colors.lit.createView() }, { binding: 8, resource: colors.scratch.createView() }]) };
      if (bindingCache) { misses.io++; ioBinding = { textures: all.slice(), groups: io }; }
    }
    const groups = new Map();
    for (const stage of stages) {
      if ((stage.id === 'primary' && center) || (stage.id === 'center' && !center)) continue;
      if (primaryTicket !== undefined && stage.io === 'primary') continue;
      const p = pass ?? encoder.beginComputePass();
      try { p.setPipeline(bank.get(stage.id)); p.setBindGroup(0, sceneGroup); p.setBindGroup(1, io[stage.io]);
        for (const [slot, { tile, tileBuffer }] of tiles.entries()) {
          const { size, stride } = stage.role ? stageRecords.get(stage.role) : {};
          const key = `${stage.role}:${stage.access}:${slot}:${slot * stride}:${size}`;
          if (stage.role && !groups.has(key)) {
            const cached = tileEntries[slot].records.get(key);
            if (bindingCache && cached) { hits.records++; groups.set(key, cached); }
            else {
              const group = device.createBindGroup({ layout: layouts[stage.access], entries: [
                { binding: 0, resource: { buffer: records.get(stage.role), offset: slot * stride, size } },
                { binding: 1, resource: { buffer: tileBuffer, size: 16 } },
              ] });
              groups.set(key, group);
              if (bindingCache) { misses.records++; tileEntries[slot].records.set(key, group); }
            }
          }
          if (stage.io === 'primary') { p.setBindGroup(2, optical); p.setBindGroup(3, tileEntries[slot].group); }
          else { p.setBindGroup(2, stage.role ? groups.get(key) : tileEntries[slot].group); p.setBindGroup(3, optical); }
          p.dispatchWorkgroups(Math.ceil(tile[2] / 8), Math.ceil(tile[3] / 8), stage.z ?? 1);
        }
      } finally { if (pass === undefined) p.end(); }
    }
    return colors[graph.output];
  }
  const encodeSample = options => encodeBatchSample({ ...options, tiles: [{ tile: options?.tile, tileBuffer: options?.tileBuffer }] });
  function dispose() {
    if (disposal) return disposal; closed = true; requested = false; ready = false;
    primaryState = undefined;
    clearBindings();
    disposal = retirement.dispose().then(() => { records.clear(); recordBytes = 0; bank.clear(); }); return disposal;
  }
  return { prepare, encodePrimary, encodeSample, encodeBatchSample, dispose, getStatus: () => ({ ready, requested, closed, capacity: [...capacity], maxTiles, recordBytes,
    bindingCache: { enabled: bindingCache, hits: { ...hits }, misses: { ...misses }, ioBundles: ioBinding ? 1 : 0,
      opticalBundles: opticalBinding ? 1 : 0, tileEntries: tileBindings.size, tileLimit: tileCacheLimit,
      recordGroups: [...tileBindings.values()].reduce((n, entry) => n + entry.records.size, 0) },
    output: graph?.output ?? null, scope: graph?.scope ?? null, ordinaryAccepted: false,
    failure: failure ? String(failure.message ?? failure) : null,
    stages: stages.map(({ id, state, milliseconds }) => ({ id, state, milliseconds })) }) };
}
