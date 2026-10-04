import { assembleBoundaryEnergyCsr } from '../engine/water/boundary-energy-csr-source.mjs';

const ENTRIES = Object.freeze(['clearSurfaceTension', 'densitySurfaceTension',
  'forceSurfaceTension', 'publishSurfaceTension']);
const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const quietDestroy = b => { try { b?.destroy(); } catch { /* partial cleanup */ } };

/** Force N only. Caller owns frozen inputs, output publication and submission/fences. */
export async function createLiquidBoundaryEnergyGpu(device, source, options = {}) {
  const capacity = options.capacity;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 65536)
    throw new RangeError('boundary energy capacity');
  const code = assembleBoundaryEnergyCsr(source);
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const owned = [];
  let scopeOpen = false;
  try {
    device.pushErrorScope('validation'); scopeOpen = true;
    const types = ['uniform', 'read-only-storage', 'storage', 'storage', 'storage',
      'storage', 'read-only-storage', 'read-only-storage', 'read-only-storage'];
    const layout = device.createBindGroupLayout({ entries: types.map((type, binding) => ({
      binding, visibility: compute, buffer: { type, minBindingSize: binding === 0 ? 64 : binding >= 7 ? 4 : 16 },
    })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const module = device.createShaderModule({ code, label: 'shared indexed boundary force N' });
    const jobs = ENTRIES.map(entryPoint => {
      const job = device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } });
      job.catch(() => {}); return job;
    });
    const allocate = (label, size) => {
      const b = device.createBuffer({ label, size, usage: usage.STORAGE | usage.COPY_SRC }); owned.push(b); return b;
    };
    const densities = allocate('boundary energy densities', capacity * 16);
    const candidate = allocate('boundary energy candidate force N', capacity * 16);
    const status = allocate('boundary energy status', 16);
    const scope = device.popErrorScope(); scopeOpen = false;
    const results = await Promise.allSettled([...jobs, scope]);
    const failed = results.find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
    if (results.at(-1).value) throw Error(results.at(-1).value.message);
    const pipelines = results.slice(0, 4).map(r => r.value);
    let dead = false;
    const checkBuffer = (b, min, max, multiple, name) => {
      if (!b || !Number.isInteger(b.size) || b.size < min || b.size > max
        || b.size % multiple || !(b.usage & usage.STORAGE)) throw new RangeError(`boundary energy ${name} buffer`);
    };
    return Object.freeze({
      capacity,
      get status() { if (dead) throw Error('boundary energy destroyed'); return status; },
      encode(encoder, { parameters, positions, published, frozen, offsets, neighbors, timestampWrites } = {}) {
        if (dead) throw Error('boundary energy destroyed');
        if (!encoder || typeof encoder.beginComputePass !== 'function') throw new TypeError('boundary energy encoder');
        if (!(parameters instanceof Uint32Array) || parameters.length !== 16)
          throw new TypeError('boundary energy parameters64');
        const words = parameters.slice(), count = words[0] + words[1];
        if (words[0] > capacity || words[1] > capacity || count > capacity)
          throw new RangeError('boundary energy combined count');
        const need = Math.max(16, count * 16);
        checkBuffer(positions, need, capacity * 16, 16, 'positions');
        checkBuffer(published, need, capacity * 16, 16, 'published');
        checkBuffer(frozen, published.size, published.size, 16, 'frozen');
        // Contents/CSR row shape are checked by the shader, not hidden host repair.
        checkBuffer(offsets, 4, (capacity + 1) * 4, 4, 'offsets');
        checkBuffer(neighbors, 4, 16000000 * 4, 4, 'neighbors');
        if (new Set([positions, published, frozen, offsets, neighbors, ...owned]).size !== 5 + owned.length)
          throw new RangeError('boundary energy aliased buffers');
        if (timestampWrites !== undefined && (!Array.isArray(timestampWrites) || timestampWrites.length !== 4))
          throw new TypeError('boundary energy four timestamp intervals');
        const uniform = device.createBuffer({ size: 64, usage: usage.UNIFORM, mappedAtCreation: true });
        try {
          new Uint32Array(uniform.getMappedRange()).set(words); uniform.unmap();
          const buffers = [uniform, positions, densities, candidate, status, published, frozen, offsets, neighbors];
          const group = device.createBindGroup({ layout,
            entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer,
              ...(binding === 7 ? { size: Math.min(buffer.size, (count + 1) * 4) } : {}) } })) });
          const lanes = [1, Math.max(1, count), Math.max(1, count), published.size / 16];
          for (let i = 0; i < pipelines.length; i++) {
            const pass = encoder.beginComputePass({ label: ENTRIES[i],
              ...(timestampWrites ? { timestampWrites: timestampWrites[i] } : {}) });
            pass.setPipeline(pipelines[i]); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(Math.ceil(lanes[i] / 64)); pass.end();
          }
          // Retire this uniform only after caller's submitted work has completed.
          return Object.freeze({ forces: published, status, uniforms: Object.freeze([uniform]) });
        } catch (error) { quietDestroy(uniform); throw error; }
      },
      destroy() {
        if (dead) return; dead = true;
        for (const b of owned) quietDestroy(b);
      },
    });
  } catch (error) {
    for (const b of owned) quietDestroy(b);
    if (scopeOpen) await device.popErrorScope().catch(() => {});
    throw error;
  }
}
