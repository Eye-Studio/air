import { assertFloorFilmOpticSnapshot } from './liquid-floor-film-publication-gpu.mjs';

/** Shared inspection pass adapter; WGSL contains the same optics in either host. */
export async function createGlassLiquidView(device, field, source, format, options = {}) {
  if (!['rgba8unorm', 'bgra8unorm'].includes(format)) throw new RangeError('glass view expects encoded UNORM output');
  const usage = globalThis.GPUBufferUsage ?? {
    UNIFORM: 64, COPY_DST: 8, COPY_SRC: 4, MAP_READ: 1, QUERY_RESOLVE: 512, STORAGE: 128,
  };
  const mapMode = globalThis.GPUMapMode ?? { READ: 1 };
  const wantProfile = options?.profileGpu === true;
  const canProfile = !!(wantProfile && device.features?.has?.('timestamp-query'));
  const model = options.surfaceModel === undefined ? 'density' : options.surfaceModel;
  if (model !== 'density' && model !== 'sparse-geometric') {
    throw new RangeError('glass view surfaceModel must be density or sparse-geometric');
  }
  const sparse = model === 'sparse-geometric';
  const status = options.status;
  const analytic=options.analyticCaps===true,components=options.components;
  const qaFloorFilmSnapshot = options.qaFloorFilmSnapshot;
  const sceneFloorFilmPacket = options.sceneFloorFilmPacket;
  const sceneFloorFilmFieldStatus = options.sceneFloorFilmFieldStatus;
  if (qaFloorFilmSnapshot != null && (sceneFloorFilmPacket != null || sceneFloorFilmFieldStatus != null)) {
    throw new TypeError('qaFloorFilmSnapshot and sceneFloorFilmPacket are mutually exclusive');
  }
  if (qaFloorFilmSnapshot != null) {
    // Privately branded owner-issued still-leased accepted snapshot only.
    // No duck-typed fabrications; no production host flag.
    if (!analytic || !sparse) {
      throw new TypeError('qa floor film snapshot requires sparse-geometric analytic caps');
    }
    assertFloorFilmOpticSnapshot(qaFloorFilmSnapshot, { field, components, status });
  }
  if (sceneFloorFilmPacket != null || sceneFloorFilmFieldStatus != null) {
    // Scene opt-in: live deposit-field packet (binding 4) + GPU CURRENT status
    // (binding 5). CURRENT=0 keeps retained live mass but optics admit empty.
    if (!analytic || !sparse) {
      throw new TypeError('scene floor film packet requires sparse-geometric analytic caps');
    }
    if (sceneFloorFilmPacket == null || sceneFloorFilmFieldStatus == null) {
      throw new TypeError('scene floor film optics require packet and deposit-field status');
    }
  }
  if(analytic&&(!sparse||!components||components===field||components===status
    ||!Number.isInteger(components.size)||components.size<8194*16
    ||!(components.usage&usage.STORAGE)||!Number.isInteger(status?.size)||status.size<32)){
    throw TypeError('analytic glass view requires distinct accepted cap STORAGE and joint status');
  }
  if(!analytic&&components!=null)throw TypeError('component buffer requires analytic caps mode');
  if (!sparse && status != null) {
    throw new TypeError('glass view status binds only for sparse-geometric');
  }
  if (sparse) {
    if (status == null || status === field) {
      throw new TypeError('sparse glass view requires a distinct STORAGE status buffer');
    }
    if (typeof status.size === 'number' && (status.size < 16 || status.size % 4 !== 0)) {
      throw new RangeError('sparse glass view status must be at least 16 STORAGE bytes');
    }
    if (typeof status.usage === 'number' && (status.usage & (usage.STORAGE ?? 128)) === 0) {
      throw new TypeError('sparse glass view status must be STORAGE');
    }
  }
  let film = null;
  let filmFieldStatus = null;
  if (qaFloorFilmSnapshot != null) {
    film = qaFloorFilmSnapshot.film;
  } else if (sceneFloorFilmPacket != null) {
    film = sceneFloorFilmPacket;
    filmFieldStatus = sceneFloorFilmFieldStatus;
  }
  if (film != null) {
    if (film === field || film === status || film === components || film === filmFieldStatus) {
      throw new TypeError('floor film packet must be distinct STORAGE');
    }
    if (!Number.isInteger(film.size) || film.size < 64 || film.size % 4 !== 0) {
      throw new RangeError('floor film packet must be at least 64 STORAGE bytes');
    }
    if (!(film.usage & (usage.STORAGE ?? 128))) {
      throw new TypeError('floor film packet must be STORAGE');
    }
  }
  if (filmFieldStatus != null) {
    if (filmFieldStatus === field || filmFieldStatus === status || filmFieldStatus === components) {
      throw new TypeError('scene floor film field status must be distinct STORAGE');
    }
    if (!Number.isInteger(filmFieldStatus.size) || filmFieldStatus.size < 32 || filmFieldStatus.size % 4 !== 0) {
      throw new RangeError('scene floor film field status must be at least 32 STORAGE bytes');
    }
    if (!(filmFieldStatus.usage & (usage.STORAGE ?? 128))) {
      throw new TypeError('scene floor film field status must be STORAGE');
    }
  }
  device.pushErrorScope('validation');
  let scopeOpen = true;
  let uniform;
  let querySet;
  let resolveBuffer;
  let readback;
  try {
    const layoutEntries = [
      { binding: 0, visibility: 2, buffer: { type: 'uniform' } },
      { binding: 1, visibility: 2, buffer: { type: 'read-only-storage' } },
    ];
    if (sparse) {
      layoutEntries.push({
        binding: 2, visibility: 2, buffer: { type: 'read-only-storage', minBindingSize: 16 },
      });
    }
    if(analytic)layoutEntries.push({binding:3,visibility:2,buffer:{type:'read-only-storage',minBindingSize:8194*16}});
    if (film) {
      layoutEntries.push({
        binding: 4, visibility: 2, buffer: { type: 'read-only-storage', minBindingSize: 64 },
      });
    }
    if (filmFieldStatus) {
      layoutEntries.push({
        binding: 5, visibility: 2, buffer: { type: 'read-only-storage', minBindingSize: 32 },
      });
    }
    const layout = device.createBindGroupLayout({ entries: layoutEntries });
    const module = device.createShaderModule({ code: source, label: 'shared glass liquid view' });
    const pipeline = await device.createRenderPipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'vsMain' }, fragment: { module, entryPoint: 'fsMain', targets: [{ format }] }, primitive: { topology: 'triangle-list' } });
    uniform = device.createBuffer({ size: 80, usage: usage.UNIFORM | usage.COPY_DST, label: 'glass camera' });
    const groupEntries = [
      { binding: 0, resource: { buffer: uniform } },
      { binding: 1, resource: { buffer: field } },
    ];
    if (sparse) groupEntries.push({ binding: 2, resource: { buffer: status } });
    if(analytic)groupEntries.push({binding:3,resource:{buffer:components}});
    if (film) groupEntries.push({ binding: 4, resource: { buffer: film } });
    if (filmFieldStatus) groupEntries.push({ binding: 5, resource: { buffer: filmFieldStatus } });
    const group = device.createBindGroup({ layout, entries: groupEntries });
    if (canProfile) {
      querySet = device.createQuerySet({ type: 'timestamp', count: 2, label: 'glass view timestamps' });
      resolveBuffer = device.createBuffer({
        size: 256, usage: usage.QUERY_RESOLVE | usage.COPY_SRC, label: 'glass view timestamp resolve',
      });
      readback = device.createBuffer({
        size: 16, usage: usage.COPY_DST | usage.MAP_READ, label: 'glass view timestamp readback',
      });
    }
    scopeOpen = false;
    const error = await device.popErrorScope();
    if (error) throw new Error(`glass view pipeline: ${error.message}`);
    let dead = false, disposal = null;
    let uniformReleased = false;
    let profilingReleased = false;
    let profileBusy = false;
    let profileJob = Promise.resolve();
    let samples = 0;
    let lastGpuMs = null;
    const timestampPeriod = typeof device.queue.getTimestampPeriod === 'function'
      ? device.queue.getTimestampPeriod()
      : 1;
    const releaseUniform = () => {
      if (uniformReleased) return;
      uniformReleased = true;
      uniform.destroy();
    };
    const releaseProfiling = () => {
      if (!canProfile || profilingReleased) return;
      profilingReleased = true;
      try { querySet?.destroy?.(); } catch { /* ignore */ }
      try { resolveBuffer?.destroy?.(); } catch { /* ignore */ }
      try { readback?.destroy?.(); } catch { /* ignore */ }
    };
    const releaseOwned = () => { releaseUniform(); releaseProfiling(); };
    // A lost device retires all submitted references, even after a failed fence.
    if (device.lost) void device.lost.then(() => { dead = true; releaseOwned(); });
    return Object.freeze({
      draw(target, parameters) {
        if (dead) throw new Error('glass view disposed');
        if (!(parameters instanceof Float32Array) || parameters.length !== 20 || !parameters.every(Number.isFinite)) throw new TypeError('glass camera requires 80 finite bytes');
        device.queue.writeBuffer(uniform, 0, parameters);
        const encoder = device.createCommandEncoder({ label: 'glass liquid view' });
        const measure = canProfile && !profileBusy && !profilingReleased;
        const passDescriptor = {
          colorAttachments: [{ view: target, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
        };
        if (measure) {
          passDescriptor.timestampWrites = {
            querySet,
            beginningOfPassWriteIndex: 0,
            endOfPassWriteIndex: 1,
          };
        }
        const pass = encoder.beginRenderPass(passDescriptor);
        pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.draw(3); pass.end();
        if (measure) {
          encoder.resolveQuerySet(querySet, 0, 2, resolveBuffer, 0);
          encoder.copyBufferToBuffer(resolveBuffer, 0, readback, 0, 16);
        }
        device.queue.submit([encoder.finish()]);
        let completion;
        try { completion = Promise.resolve(device.queue.onSubmittedWorkDone()); }
        catch (error) { completion = Promise.reject(error); }
        if (measure) {
          profileBusy = true;
          const job = completion.then(async () => {
            if (profilingReleased || dead) return null;
            await readback.mapAsync(mapMode.READ);
            try {
              if (profilingReleased || dead) return null;
              const copy = readback.getMappedRange(0, 16).slice(0);
              const times = new BigUint64Array(copy);
              const begin = times[0];
              const end = times[1];
              if (end < begin) return null;
              const period = +timestampPeriod;
              if (!Number.isFinite(period) || period <= 0) return null;
              const ns = Number(end - begin) * period;
              const ms = ns / 1e6;
              if (!Number.isFinite(ms) || ms < 0) return null;
              samples += 1;
              lastGpuMs = ms;
              return ms;
            } finally {
              try { readback.unmap(); } catch { /* ignore */ }
            }
          }).catch(() => null).finally(() => {
            profileBusy = false;
          });
          profileJob = job;
        }
        return { completion, measurement: measure ? profileJob : null };
      },
      get profile() {
        if (!canProfile) return null;
        return { samples, lastGpuMs };
      },
      dispose() {
        dead = true;
        if (!disposal) {
          disposal = Promise.resolve()
            .then(() => profileJob)
            .then(() => device.queue.onSubmittedWorkDone())
            .then(releaseOwned)
            .catch(error => { disposal = null; throw error; });
        }
        return disposal;
      },
    });
  } catch (error) {
    if (scopeOpen) await device.popErrorScope().catch(() => {});
    try { querySet?.destroy?.(); } catch { /* ignore */ }
    try { resolveBuffer?.destroy?.(); } catch { /* ignore */ }
    try { readback?.destroy?.(); } catch { /* ignore */ }
    uniform?.destroy();
    throw error;
  }
}
