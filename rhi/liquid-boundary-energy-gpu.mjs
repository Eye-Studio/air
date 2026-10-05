import { validateBoundaryCountSnapshot } from './liquid-boundary-count-gpu.mjs';
import { assembleBoundaryEnergyCsr } from '../engine/water/boundary-energy-csr-source.mjs';
import { assembleWeightedBoundaryEnergyCsr, WEIGHTED_BOUNDARY_ENERGY_BINDINGS } from '../engine/water/boundary-energy-weighted-source.mjs';
import { specializeDynamicBoundaryEnergy } from '../engine/water/boundary-dynamic-count-source.mjs';

const ENTRIES = Object.freeze(['clearSurfaceTension', 'densitySurfaceTension',
  'forceSurfaceTension', 'publishSurfaceTension']);
const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const quietDestroy = b => { try { b?.destroy(); } catch { /* partial cleanup */ } };

/** Force N only. Caller owns frozen inputs, output publication and submission/fences. */
export async function createLiquidBoundaryEnergyGpu(device, source, options = {}) {
  const capacity = options.capacity;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 65536)
    throw new RangeError('boundary energy capacity');
  const weightedVolumes = options.weightedVolumes ?? false;
  if (typeof weightedVolumes !== 'boolean') throw new TypeError('boundary weightedVolumes must be boolean');
  const dynamicCounts = options.dynamicCounts ?? false;
  if (typeof dynamicCounts !== 'boolean') throw new TypeError('boundary energy dynamicCounts must be boolean');
  const assembled = weightedVolumes ? assembleWeightedBoundaryEnergyCsr(source) : assembleBoundaryEnergyCsr(source);
  const code = dynamicCounts ? specializeDynamicBoundaryEnergy(assembled) : assembled;
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const owned = [];
  let scopeOpen = false;
  try {
    device.pushErrorScope('validation'); scopeOpen = true;
    const types = ['uniform', 'read-only-storage', 'storage', 'storage', 'storage',
      'storage', 'read-only-storage', 'read-only-storage', 'read-only-storage', 'read-only-storage'];
    const bindingLists = weightedVolumes ? ENTRIES.map(entry => WEIGHTED_BOUNDARY_ENERGY_BINDINGS[entry])
      : [Array.from({ length: 9 }, (_, i) => i)];
    const layouts = bindingLists.map(bindings => device.createBindGroupLayout({ entries: bindings.map(binding => ({
      binding, visibility: compute, buffer: { type: types[binding], minBindingSize: binding === 0 ? 64 : binding >= 7 ? 4 : 16 },
    })) }));
    const pipelineLayouts = layouts.map(layout => device.createPipelineLayout({ bindGroupLayouts: [layout] }));
    const module = device.createShaderModule({ code, label: 'shared indexed boundary force N' });
    const jobs = ENTRIES.map((entryPoint, i) => {
      const job = device.createComputePipelineAsync({ layout: pipelineLayouts[weightedVolumes ? i : 0], compute: { module, entryPoint } });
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
      encode(encoder, { parameters, positions, published, frozen, offsets, neighbors, volumes, timestampWrites,
        countSnapshot } = {}) {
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
        if (weightedVolumes) checkBuffer(volumes, Math.max(4, count * 4), capacity * 4, 4, 'volumes');
        else if (volumes != null) throw new RangeError('boundary volumes require weightedVolumes');
        const peers = [positions, published, frozen, offsets, neighbors, ...owned];
        if (weightedVolumes) peers.push(volumes);
        if (new Set(peers).size !== peers.length)
          throw new RangeError('boundary energy aliased buffers');
        if (dynamicCounts) {
          if (countSnapshot === undefined) throw new RangeError('boundary energy dynamicCounts requires countSnapshot');
          if (typeof encoder.copyBufferToBuffer !== 'function') throw new TypeError('boundary energy encoder');
        } else if (countSnapshot !== undefined)
          throw new RangeError('boundary energy countSnapshot requires dynamicCounts');
        const snapshotBuffer = dynamicCounts
          ? validateBoundaryCountSnapshot(countSnapshot, usage, peers) : undefined;
        if (timestampWrites !== undefined && (!Array.isArray(timestampWrites) || timestampWrites.length !== 4))
          throw new TypeError('boundary energy four timestamp intervals');
        const uniform = device.createBuffer({ size: 64,
          usage: dynamicCounts ? usage.UNIFORM | usage.COPY_DST : usage.UNIFORM, mappedAtCreation: true });
        try {
          new Uint32Array(uniform.getMappedRange()).set(words); uniform.unmap();
          const buffers = [uniform, positions, densities, candidate, status, published, frozen, offsets, neighbors, volumes];
          const groups = bindingLists.map((bindings, i) => device.createBindGroup({ layout: layouts[i],
            entries: bindings.map(binding => ({ binding, resource: { buffer: buffers[binding],
              ...(binding === 7 ? { size: Math.min(buffers[binding].size, (count + 1) * 4) } : {}) } })) }));
          if (snapshotBuffer) encoder.copyBufferToBuffer(snapshotBuffer, 4, uniform, 4, 4);
          const lanes = [1, Math.max(1, count), Math.max(1, count), published.size / 16];
          for (let i = 0; i < pipelines.length; i++) {
            const pass = encoder.beginComputePass({ label: ENTRIES[i],
              ...(timestampWrites ? { timestampWrites: timestampWrites[i] } : {}) });
            pass.setPipeline(pipelines[i]); pass.setBindGroup(0, groups[weightedVolumes ? i : 0]);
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
