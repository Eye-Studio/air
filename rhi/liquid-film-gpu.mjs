import { LiquidFilmAbi, packLiquidFilmParameters } from '../engine/water/liquid-film.mjs';

const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const ENTRIES = Object.freeze(['clearFilm', 'validateFilm', 'sampleFilm', 'publishFilm']);

/** Geometric film H only. Caller owns frozen inputs, submission and retirement fences.
 * On encode failure discard the partial encoder; never submit it after uniform retirement.
 */
export async function createLiquidFilmGpu(device, source, options = {}) {
  if (typeof source !== 'string' || !source.trim()) throw TypeError('liquid film WGSL');
  const queryCapacity = options.queryCapacity, depositCapacity = options.depositCapacity;
  if (!Number.isInteger(queryCapacity) || queryCapacity < 1 || queryCapacity > LiquidFilmAbi.maxQueries
    || !Number.isInteger(depositCapacity) || depositCapacity < 1
    || depositCapacity > LiquidFilmAbi.maxDeposits
    || queryCapacity * depositCapacity > LiquidFilmAbi.maxWork)
    throw RangeError('liquid film capacity');
  const usage = Object.freeze({ ...(options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE) });
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const owned = new Set();
  const release = () => {
    const errors = [];
    for (const buffer of owned) {
      try { buffer.destroy(); owned.delete(buffer); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'liquid film resource destruction');
  };
  let scopesOpen = 0;
  const closeScopes = async () => {
    const pending = [];
    while (scopesOpen) { scopesOpen--; pending.push(device.popErrorScope()); }
    const results = await Promise.allSettled(pending);
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    const captured = results.find(result => result.value);
    if (captured) throw Error(captured.value.message);
  };
  try {
    device.pushErrorScope('validation'); scopesOpen++;
    device.pushErrorScope('out-of-memory'); scopesOpen++;
    const types = ['uniform', 'read-only-storage', 'read-only-storage', 'storage',
      'storage', 'storage', 'read-only-storage'];
    const layout = device.createBindGroupLayout({ entries: types.map((type, binding) => ({
      binding, visibility: compute, buffer: { type, minBindingSize: binding === 0 ? 32 : 16 },
    })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const module = device.createShaderModule({ code: source, label: 'shared geometric liquid film' });
    if (typeof module.getCompilationInfo === 'function') {
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter(message => message.type === 'error');
      if (errors.length) throw Error(errors.map(message =>
        `liquid film WGSL ${message.lineNum}:${message.linePos}: ${message.message}`).join('\n'));
    }
    const jobs = ENTRIES.map(entryPoint => {
      const job = device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } });
      job.catch(() => {}); return job;
    });
    const results = await Promise.allSettled(jobs);
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    const pipelines = results.map(result => result.value);
    await closeScopes();
    device.pushErrorScope('validation'); scopesOpen++;
    device.pushErrorScope('out-of-memory'); scopesOpen++;
    const allocate = (label, size) => {
      const buffer = device.createBuffer({ label, size, usage: usage.STORAGE | usage.COPY_SRC });
      owned.add(buffer); return buffer;
    };
    const candidate = allocate('liquid film candidate', queryCapacity * 16);
    const status = allocate('liquid film status', 16);
    await closeScopes();
    let dead = false;
    const check = (b, min, max, multiple, label) => {
      if (!b || !Number.isInteger(b.size) || b.size < min || b.size > max || b.size % multiple
        || !(b.usage & usage.STORAGE)) throw RangeError(`liquid film ${label} buffer`);
    };
    return Object.freeze({
      queryCapacity,
      depositCapacity,
      get status() { if (dead) throw Error('liquid film destroyed'); return status; },
      encode(encoder, { queries, deposits, queryCount, depositCount, spec, published, frozen,
        timestampWrites } = {}) {
        if (dead) throw Error('liquid film destroyed');
        if (!encoder || typeof encoder.beginComputePass !== 'function') throw TypeError('liquid film encoder');
        const parameters = packLiquidFilmParameters(queryCount, depositCount, spec);
        if (queryCount > queryCapacity || depositCount > depositCapacity)
          throw RangeError('liquid film active counts');
        check(queries, Math.max(16, queryCount * 16), queryCapacity * 16, 16, 'queries');
        check(deposits, Math.max(16, depositCount * 16), depositCapacity * 16, 16, 'deposits');
        check(published, queryCapacity * 16, queryCapacity * 16, 16, 'published');
        check(frozen, queryCapacity * 16, queryCapacity * 16, 16, 'frozen');
        const buffers = [queries, deposits, candidate, status, published, frozen];
        if (new Set(buffers).size !== buffers.length) throw RangeError('liquid film aliased buffers');
        if (timestampWrites !== undefined && (!Array.isArray(timestampWrites) || timestampWrites.length !== ENTRIES.length))
          throw TypeError('liquid film four timestamp intervals');
        const uniform = device.createBuffer({ size: 32, usage: usage.UNIFORM, mappedAtCreation: true });
        try {
          new Uint32Array(uniform.getMappedRange()).set(parameters); uniform.unmap();
          const group = device.createBindGroup({ layout, entries: [uniform, ...buffers].map((buffer, binding) => ({
            binding, resource: { buffer },
          })) });
          const maxCounts = Math.max(queryCount, depositCount);
          const dispatches = [[1, 1], [Math.max(1, Math.ceil(maxCounts / 64)), 1],
            [Math.max(1, Math.ceil(queryCount / 64)), 1], [Math.ceil(queryCapacity / 64), 1]];
          for (let i = 0; i < pipelines.length; i++) {
            const pass = encoder.beginComputePass({ label: ENTRIES[i],
              ...(timestampWrites ? { timestampWrites: timestampWrites[i] } : {}) });
            pass.setPipeline(pipelines[i]); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(...dispatches[i]); pass.end();
          }
          return Object.freeze({ published, status, uniforms: Object.freeze([uniform]) });
        } catch (error) {
          try { uniform.destroy(); } catch (cleanupError) {
            const wrapped = new AggregateError([error, cleanupError], 'liquid film encode cleanup', { cause: error });
            wrapped.retireResources = () => uniform.destroy();
            throw wrapped;
          }
          throw error;
        }
      },
      destroy() { dead = true; release(); },
    });
  } catch (error) {
    let cleanupError;
    try { release(); } catch (failure) { cleanupError = failure; }
    if (scopesOpen) await closeScopes().catch(() => {});
    if (cleanupError) {
      const wrapped = new AggregateError([error, cleanupError], 'liquid film initialization cleanup', { cause: error });
      wrapped.retireResources = release;
      throw wrapped;
    }
    throw error;
  }
}
