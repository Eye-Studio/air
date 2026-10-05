import { assembleImplicitFloorSource } from '../engine/water/implicit-floor-source.mjs';
import { IMPLICIT_FLOOR_ENTRIES as ENTRIES, IMPLICIT_FLOOR_SLOTS,
  IMPLICIT_FLOOR_MAX_REAL, packImplicitFloorParameters } from '../engine/water/implicit-floor-parameters.mjs';

const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });

/** Forces N only. Caller owns frozen inputs, submission and retirement fences. */
export async function createLiquidImplicitFloorGpu(device, sources, options = {}) {
  const capacity = options.capacity;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > IMPLICIT_FLOOR_MAX_REAL)
    throw RangeError('implicit floor capacity');
  const usage = Object.freeze({ ...(options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE) });
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const code = assembleImplicitFloorSource(sources?.boundaryEnergy, sources?.floorBoundary, sources?.implicitFloor);
  const owned = new Set();
  const release = () => {
    const errors = [];
    for (const buffer of owned) {
      try { buffer.destroy(); owned.delete(buffer); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'implicit floor resource destruction');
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
    const types = ['uniform', 'read-only-storage', 'read-only-storage', 'storage', 'storage',
      'storage', 'storage', 'storage', 'read-only-storage'];
    const layout = device.createBindGroupLayout({ entries: types.map((type, binding) => ({
      binding, visibility: compute, buffer: { type, minBindingSize: binding === 0 ? 96 : binding === 2 ? 4 : 16 },
    })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const module = device.createShaderModule({ code, label: 'shared local finite floor force' });
    if (typeof module.getCompilationInfo === 'function') {
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter(message => message.type === 'error');
      if (errors.length) throw Error(errors.map(message =>
        `implicit floor WGSL ${message.lineNum}:${message.linePos}: ${message.message}`).join('\n'));
    }
    const jobs = ENTRIES.map(entryPoint => {
      const job = device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } });
      job.catch(() => {}); return job;
    });
    const results = await Promise.allSettled(jobs);
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    const pipelines = results.map(result => result.value);
    const allocate = (label, size) => {
      const buffer = device.createBuffer({ label, size, usage: usage.STORAGE | usage.COPY_SRC });
      owned.add(buffer); return buffer;
    };
    const densities = allocate('implicit floor real densities', capacity * 16);
    const virtual = allocate('implicit floor local queried densities', capacity * IMPLICIT_FLOOR_SLOTS * 16);
    const candidate = allocate('implicit floor private force N', capacity * 16);
    const status = allocate('implicit floor status', 16);
    await closeScopes();
    let dead = false;
    const check = (b, min, max, multiple, label) => {
      if (!b || !Number.isInteger(b.size) || b.size < min || b.size > max || b.size % multiple
        || !(b.usage & usage.STORAGE)) throw RangeError(`implicit floor ${label} buffer`);
    };
    return Object.freeze({
      capacity,
      get status() { if (dead) throw Error('implicit floor destroyed'); return status; },
      encode(encoder, { physical, countF, countB, positions, volumes, published, frozen, timestampWrites } = {}) {
        if (dead) throw Error('implicit floor destroyed');
        if (!encoder || typeof encoder.beginComputePass !== 'function') throw TypeError('implicit floor encoder');
        const parameters = packImplicitFloorParameters({ ...physical, countF, countB, capacity });
        const count = countF + countB;
        check(positions, Math.max(16, count * 16), capacity * 16, 16, 'positions');
        check(volumes, Math.max(4, count * 4), capacity * 4, 4, 'volumes');
        check(published, capacity * 16, capacity * 16, 16, 'published');
        check(frozen, capacity * 16, capacity * 16, 16, 'frozen');
        const buffers = [positions, volumes, densities, virtual, candidate, status, published, frozen];
        if (new Set(buffers).size !== buffers.length) throw RangeError('implicit floor aliased buffers');
        if (timestampWrites !== undefined && (!Array.isArray(timestampWrites) || timestampWrites.length !== ENTRIES.length))
          throw TypeError('implicit floor five timestamp intervals');
        const uniform = device.createBuffer({ size: 96, usage: usage.UNIFORM, mappedAtCreation: true });
        try {
          new Uint32Array(uniform.getMappedRange()).set(parameters); uniform.unmap();
          const group = device.createBindGroup({ layout, entries: [uniform, ...buffers].map((buffer, binding) => ({
            binding, resource: { buffer },
          })) });
          const dispatches = [[1, 1], [Math.max(1, Math.ceil(count / 64)), 1],
            [Math.ceil(IMPLICIT_FLOOR_SLOTS / 64), Math.max(1, count)],
            [Math.max(1, Math.ceil(count / 64)), 1], [Math.ceil(capacity / 64), 1]];
          for (let i = 0; i < pipelines.length; i++) {
            const pass = encoder.beginComputePass({ label: ENTRIES[i],
              ...(timestampWrites ? { timestampWrites: timestampWrites[i] } : {}) });
            pass.setPipeline(pipelines[i]); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(...dispatches[i]); pass.end();
          }
          return Object.freeze({ forces: published, status, uniforms: Object.freeze([uniform]) });
        } catch (error) {
          try { uniform.destroy(); } catch (cleanupError) {
            const wrapped = new AggregateError([error, cleanupError], 'implicit floor encode cleanup', { cause: error });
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
      const wrapped = new AggregateError([error, cleanupError], 'implicit floor initialization cleanup', { cause: error });
      wrapped.retireResources = release;
      throw wrapped;
    }
    throw error;
  }
}
