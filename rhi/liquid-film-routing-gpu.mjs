import { FilmRoutingAbi, filmRoutingLayout, packFilmRoutingParameters } from '../engine/water/liquid-film-routing.mjs';

const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const ENTRIES = Object.freeze(['clearRouting', 'classifyRouting', 'packRouting', 'publishRouting']);

/** Render partition only. Caller owns frozen inputs, submission and retirement fences.
 * On encode failure discard the partial encoder; never submit it after uniform retirement.
 */
export async function createLiquidFilmRoutingGpu(device, source, options = {}) {
  if (typeof source !== 'string' || !source.trim()) throw TypeError('liquid film routing WGSL');
  const capacity = options.capacity;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > FilmRoutingAbi.maxParticles)
    throw RangeError('liquid film routing capacity');
  const usage = Object.freeze({ ...(options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE) });
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const layout = filmRoutingLayout(capacity);
  const owned = new Set();
  const release = () => {
    const errors = [];
    for (const buffer of owned) {
      try { buffer.destroy(); owned.delete(buffer); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'liquid film routing resource destruction');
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
    const types = ['uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage',
      'read-only-storage', 'storage', 'storage', 'storage', 'read-only-storage'];
    const sizes = [48, 16, 16, 48, 4, 16, 16, 16, 16];
    const bindLayout = device.createBindGroupLayout({ entries: types.map((type, binding) => ({
      binding, visibility: compute, buffer: { type, minBindingSize: sizes[binding] },
    })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindLayout] });
    const module = device.createShaderModule({ code: source, label: 'shared liquid film routing' });
    if (typeof module.getCompilationInfo === 'function') {
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter(message => message.type === 'error');
      if (errors.length) throw Error(errors.map(message =>
        `liquid film routing WGSL ${message.lineNum}:${message.linePos}: ${message.message}`).join('\n'));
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
    const candidate = allocate('liquid film routing candidate', layout.bytes);
    const status = allocate('liquid film routing status', 16);
    await closeScopes();
    let dead = false;
    const check = (b, min, max, multiple, label) => {
      if (!b || !Number.isInteger(b.size) || b.size < min || b.size > max || b.size % multiple
        || !(b.usage & usage.STORAGE)) throw RangeError(`liquid film routing ${label} buffer`);
    };
    return Object.freeze({
      capacity,
      get status() { if (dead) throw Error('liquid film routing destroyed'); return status; },
      encode(encoder, { positions, velocities, vessel, rootStatus, count, spec, published, frozen } = {}) {
        if (dead) throw Error('liquid film routing destroyed');
        if (!encoder || typeof encoder.beginComputePass !== 'function') throw TypeError('liquid film routing encoder');
        const parameters = packFilmRoutingParameters(count, capacity, spec);
        check(positions, Math.max(16, count * 16), capacity * 16, 16, 'positions');
        check(velocities, Math.max(16, count * 16), capacity * 16, 16, 'velocities');
        check(vessel, 48, 48, 16, 'vessel');
        check(rootStatus, 4, Infinity, 4, 'rootStatus');
        check(published, layout.bytes, layout.bytes, 4, 'published');
        check(frozen, layout.bytes, layout.bytes, 4, 'frozen');
        const buffers = [positions, velocities, vessel, rootStatus, candidate, status, published, frozen];
        if (new Set(buffers).size !== buffers.length) throw RangeError('liquid film routing aliased buffers');
        const uniform = device.createBuffer({ size: 48, usage: usage.UNIFORM, mappedAtCreation: true });
        try {
          new Uint32Array(uniform.getMappedRange()).set(parameters); uniform.unmap();
          const group = device.createBindGroup({ layout: bindLayout, entries: [uniform, ...buffers].map((buffer, binding) => ({
            binding, resource: { buffer },
          })) });
          const dispatches = [[1, 1], [Math.max(1, Math.ceil(count / 64)), 1],
            [1, 1], [Math.ceil(layout.words / 64), 1]];
          for (let i = 0; i < pipelines.length; i++) {
            const pass = encoder.beginComputePass({ label: ENTRIES[i] });
            pass.setPipeline(pipelines[i]); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(...dispatches[i]); pass.end();
          }
          return Object.freeze({ published, status, uniforms: Object.freeze([uniform]) });
        } catch (error) {
          try { uniform.destroy(); } catch (cleanupError) {
            const wrapped = new AggregateError([error, cleanupError], 'liquid film routing encode cleanup', { cause: error });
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
      const wrapped = new AggregateError([error, cleanupError], 'liquid film routing initialization cleanup', { cause: error });
      wrapped.retireResources = release;
      throw wrapped;
    }
    throw error;
  }
}
