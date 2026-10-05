import { packFloorBoundaryParameters, FLOOR_BOUNDARY_ENTRIES,
  FLOOR_CANDIDATES_PER_PARTICLE } from '../engine/water/floor-boundary-gpu-parameters.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };

/** GPU-only floor samples/volumes for later energy CSR; no particle readback. */
export async function createLiquidFloorBoundaryGpu(device, source, options) {
  options = { ...options, ...(options?.anchorXZ ? { anchorXZ: Array.from(options.anchorXZ) } : {}) };
  const initial = packFloorBoundaryParameters({ ...options, count: 0 });
  if (typeof source !== 'string' || !source.trim()) throw TypeError('floor WGSL source');
  const usage = Object.freeze({ ...(options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE) });
  const stage = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const candidateCapacity = initial[1], hashCapacity = initial[2], sampleCapacity = initial[3];
  const owned = [];
  let scopeOpen = false;
  try {
    device.pushErrorScope('validation'); scopeOpen = true;
    const layout = device.createBindGroupLayout({ entries: Array.from({ length: 9 }, (_, binding) => ({
      binding, visibility: stage, buffer: { type: binding === 0 ? 'uniform'
        : binding === 1 ? 'read-only-storage' : 'storage',
      minBindingSize: binding === 0 ? 64 : [1, 2, 6, 8].includes(binding) ? 16 : 4 },
    })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const module = device.createShaderModule({ code: source, label: 'local halfspace floor quadrature' });
    if (typeof module.getCompilationInfo === 'function') {
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter(m => m.type === 'error');
      if (errors.length) throw Error(errors.map(m => `floor WGSL ${m.lineNum}:${m.linePos}: ${m.message}`).join('\n'));
    }
    const jobs = FLOOR_BOUNDARY_ENTRIES.map(entryPoint => {
      const job = device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } });
      job.catch(() => {}); return job;
    });
    const allocate = (label, size) => {
      const b = device.createBuffer({ label, size, usage: usage.STORAGE | usage.COPY_SRC });
      owned.push(b); return b;
    };
    const candidates = allocate('floor voxel candidate keys', candidateCapacity * 16);
    const links = allocate('floor hash candidate links', candidateCapacity * 4);
    const heads = allocate('floor hash heads', hashCapacity * 4);
    const selected = allocate('floor unique ranks', (candidateCapacity + 1) * 4);
    const positions = allocate('floor sample positions', sampleCapacity * 16);
    const volumes = allocate('floor sample volume weights', sampleCapacity * 4);
    const status = allocate('floor staging status', 16);
    const scope = device.popErrorScope(); scopeOpen = false;
    const results = await Promise.allSettled([...jobs, scope]);
    const failed = results.find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
    if (results.at(-1).value) throw Error(results.at(-1).value.message);
    const pipelines = results.slice(0, jobs.length).map(r => r.value);
    let dead = false;
    return Object.freeze({ positions, volumes, status, sampleCapacity, selectionCounter:selected,
      encode(encoder, fluidPositions, count, metrics = {}) {
        if (dead) throw Error('floor GPU owner destroyed');
        if (!encoder || typeof encoder.beginComputePass !== 'function') throw TypeError('floor encoder');
        const parameters = packFloorBoundaryParameters({ ...options, ...metrics, count });
        if ([1, 2, 3, 8, 9].some(i => parameters[i] !== initial[i]))
          throw RangeError('floor GPU immutable allocation configuration');
        if (!fluidPositions || !Number.isInteger(fluidPositions.size)
          || fluidPositions.size < Math.max(16, count * 16)
          || fluidPositions.size > options.fluidCapacity * 16 || fluidPositions.size % 16
          || !(fluidPositions.usage & usage.STORAGE) || owned.includes(fluidPositions))
          throw RangeError('floor GPU fluid positions buffer');
        const uniform = device.createBuffer({ size: 64, usage: usage.UNIFORM, mappedAtCreation: true });
        try {
          new Uint32Array(uniform.getMappedRange()).set(parameters); uniform.unmap();
          const buffers = [uniform, fluidPositions, candidates, links, heads, selected, positions, volumes, status];
          const group = device.createBindGroup({ layout, entries: buffers.map((buffer, binding) => ({
            binding, resource: { buffer },
          })) });
          const active = count * FLOOR_CANDIDATES_PER_PARTICLE;
          const lanes = [Math.max(active + 1, hashCapacity), active, active, active, active];
          for (let i = 0; i < pipelines.length; i++) {
            const pass = encoder.beginComputePass({ label: FLOOR_BOUNDARY_ENTRIES[i] });
            pass.setPipeline(pipelines[i]); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(Math.max(1, Math.ceil(lanes[i] / 64))); pass.end();
          }
          return Object.freeze({ positions, volumes, status, uniforms: Object.freeze([uniform]) });
        } catch (error) { uniform.destroy(); throw error; }
      },
      // Caller must fence all submitted encodes and retire returned uniforms first.
      destroy() {
        dead = true;
        const errors = [];
        for (const buffer of [...owned]) {
          try { buffer.destroy(); owned.splice(owned.indexOf(buffer), 1); }
          catch (error) { errors.push(error); }
        }
        if (errors.length) throw new AggregateError(errors, 'floor GPU retirement failed');
      },
    });
  } catch (error) {
    if (scopeOpen) { try { await device.popErrorScope(); } catch { /* retain originating failure */ } }
    for (const b of owned) { try { b.destroy(); } catch { /* device creation never submitted work */ } }
    throw error;
  }
}
