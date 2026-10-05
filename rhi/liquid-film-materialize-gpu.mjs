import { FilmRoutingAbi, filmRoutingLayout } from '../engine/water/liquid-film-routing.mjs';

const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const ENTRIES = Object.freeze([
  'clearFilmMaterialize', 'validateFilmMaterialize', 'materializeFilmRecords',
  'publishFilmMaterializeCounts',
]);

function packFilmMaterializeParameters(capacity) {
  const layout = filmRoutingLayout(capacity);
  return Uint32Array.of(capacity, layout.words, layout.bulkIds, layout.filmIds,
    layout.bulkPositions, layout.filmDeposits, 0, 0);
}

/** Compact bulk/film arrays from a frozen routing publication. Caller owns
 * submission, fences and uniform retirement. Do not submit a partial encoder.
 */
export async function createLiquidFilmMaterializeGpu(device, source, options = {}) {
  if (typeof source !== 'string' || !source.trim()) throw TypeError('liquid film materialize WGSL');
  const capacity = options.capacity;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > FilmRoutingAbi.maxParticles)
    throw RangeError('liquid film materialize capacity');
  const usage = Object.freeze({ ...(options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE) });
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const layout = filmRoutingLayout(capacity);
  const owned = new Set();
  const release = () => {
    const errors = [];
    for (const buffer of owned) {
      try { buffer.destroy(); owned.delete(buffer); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'liquid film materialize resource destruction');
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
      'storage', 'storage'];
    const sizes = [32, 16, 16, 16, 16, 16];
    const bindLayout = device.createBindGroupLayout({ entries: types.map((type, binding) => ({
      binding, visibility: compute, buffer: { type, minBindingSize: sizes[binding] },
    })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindLayout] });
    const module = device.createShaderModule({ code: source, label: 'shared liquid film materialize' });
    if (typeof module.getCompilationInfo === 'function') {
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter(message => message.type === 'error');
      if (errors.length) throw Error(errors.map(message =>
        `liquid film materialize WGSL ${message.lineNum}:${message.linePos}: ${message.message}`).join('\n'));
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
    const bulkPositions = allocate('liquid film materialize bulk', capacity * 16);
    const filmDeposits = allocate('liquid film materialize film', capacity * 16);
    const counts = allocate('liquid film materialize counts', 16);
    await closeScopes();
    let dead = false;
    const check = (b, min, max, multiple, label) => {
      if (!b || !Number.isInteger(b.size) || b.size < min || b.size > max || b.size % multiple
        || !(b.usage & usage.STORAGE)) throw RangeError(`liquid film materialize ${label} buffer`);
    };
    return Object.freeze({
      capacity,
      get bulkPositions() { if (dead) throw Error('liquid film materialize destroyed'); return bulkPositions; },
      get filmDeposits() { if (dead) throw Error('liquid film materialize destroyed'); return filmDeposits; },
      get counts() { if (dead) throw Error('liquid film materialize destroyed'); return counts; },
      encode(encoder, { publication, routingStatus } = {}) {
        if (dead) throw Error('liquid film materialize destroyed');
        if (!encoder || typeof encoder.beginComputePass !== 'function')
          throw TypeError('liquid film materialize encoder');
        const parameters = packFilmMaterializeParameters(capacity);
        check(publication, layout.bytes, layout.bytes, 4, 'publication');
        check(routingStatus, 16, Infinity, 4, 'routingStatus');
        const buffers = [publication, routingStatus, bulkPositions, filmDeposits, counts];
        if (new Set(buffers).size !== buffers.length)
          throw RangeError('liquid film materialize aliased buffers');
        const uniform = device.createBuffer({ size: 32, usage: usage.UNIFORM, mappedAtCreation: true });
        try {
          new Uint32Array(uniform.getMappedRange()).set(parameters); uniform.unmap();
          const group = device.createBindGroup({ layout: bindLayout, entries: [uniform, ...buffers].map((buffer, binding) => ({
            binding, resource: { buffer, size: binding === 2 ? 16 : buffer.size },
          })) });
          const lanes = Math.ceil(capacity / 64);
          const dispatches = [[lanes, 1], [1, 1], [lanes, 1], [1, 1]];
          for (let i = 0; i < pipelines.length; i++) {
            const pass = encoder.beginComputePass({ label: ENTRIES[i] });
            pass.setPipeline(pipelines[i]); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(...dispatches[i]); pass.end();
          }
          return Object.freeze({
            bulkPositions, filmDeposits, counts, uniforms: Object.freeze([uniform]),
          });
        } catch (error) {
          try { uniform.destroy(); } catch (cleanupError) {
            const wrapped = new AggregateError([error, cleanupError],
              'liquid film materialize encode cleanup', { cause: error });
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
      const wrapped = new AggregateError([error, cleanupError],
        'liquid film materialize initialization cleanup', { cause: error });
      wrapped.retireResources = release;
      throw wrapped;
    }
    throw error;
  }
}
