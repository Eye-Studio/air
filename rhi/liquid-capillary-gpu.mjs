import { packSurfaceEnergyParameters } from '../engine/water/surface-energy-reference.mjs';

const ENERGY_ENTRIES = Object.freeze([
  'clearSurfaceTension',
  'densitySurfaceTension',
  'forceSurfaceTension',
  'publishSurfaceTension',
]);
const KICK_ENTRY = 'kickSurfaceEnergy';
const WORKGROUP = 64;
const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });

function destroyQuiet(resource) {
  try { resource?.destroy?.(); } catch { /* partial cleanup */ }
}

function workgroups(lanes) {
  return Math.max(1, Math.ceil(lanes / WORKGROUP));
}

function packKickParameters(count, capacity, dt) {
  if (!Number.isInteger(count) || count < 0 || count > capacity) {
    throw new RangeError('capillary kick count');
  }
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 512) {
    throw new RangeError('capillary kick capacity');
  }
  if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0 || dt > 1) {
    throw new RangeError('capillary kick dt');
  }
  if (dt > 0 && Math.fround(dt) === 0) throw new RangeError('capillary kick dt underflows float32');
  const words = new Uint32Array(4);
  words[0] = count >>> 0;
  words[1] = capacity >>> 0;
  new Float32Array(words.buffer)[2] = Math.fround(dt);
  words[3] = 0;
  return words;
}

function mappedUniform(device, usage, label, words) {
  const buffer = device.createBuffer({
    label, size: words.byteLength, usage: usage.UNIFORM, mappedAtCreation: true,
  });
  try {
    new Uint32Array(buffer.getMappedRange()).set(words);
    buffer.unmap();
    return buffer;
  } catch (error) {
    destroyQuiet(buffer);
    throw error;
  }
}

function assertExternal(buffer, bytes, usage, label) {
  if (!buffer || !Number.isInteger(buffer.size) || buffer.size < bytes
    || !(buffer.usage & usage.STORAGE)) {
    throw new RangeError(`${label} needs a full GPU storage buffer`);
  }
}

/** Portable GPU capillary encoder: shared energy ABI + kick, no queue submit. */
export async function createLiquidCapillaryGpu(device, sources = {}, options = {}) {
  const capacity = options.capacity;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 512) {
    throw new RangeError('capillary capacity must be an integer in 1..512');
  }
  if (typeof sources.energy !== 'string' || !sources.energy.trim()) {
    throw new TypeError('capillary energy WGSL required');
  }
  if (typeof sources.kick !== 'string' || !sources.kick.trim()) {
    throw new TypeError('capillary kick WGSL required');
  }
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const storage = usage.STORAGE | usage.COPY_SRC | usage.COPY_DST;
  const particleBytes = capacity * 16;
  const owned = [];
  const track = (buffer) => { owned.push(buffer); return buffer; };
  const allocate = (label, size) => track(device.createBuffer({ label, size, usage: storage }));

  device.pushErrorScope('validation');
  let scopeOpen = true;
  try {
    const energyLayout = device.createBindGroupLayout({
      label: 'capillary energy ABI',
      entries: Array.from({ length: 7 }, (_, binding) => ({
        binding, visibility: compute, buffer: {
          type: binding === 0 ? 'uniform'
            : binding === 1 || binding === 6 ? 'read-only-storage' : 'storage',
          minBindingSize: binding === 0 ? 48 : 16,
        },
      })),
    });
    const kickLayout = device.createBindGroupLayout({
      label: 'capillary kick ABI',
      entries: Array.from({ length: 6 }, (_, binding) => ({
        binding, visibility: compute, buffer: {
          type: binding === 0 ? 'uniform'
            : binding === 1 || binding === 2 || binding === 3 ? 'read-only-storage' : 'storage',
          minBindingSize: binding === 0 ? 16 : 16,
        },
      })),
    });
    const energyPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [energyLayout] });
    const kickPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [kickLayout] });
    const energyModule = device.createShaderModule({
      code: sources.energy, label: 'verbatim capillary surface energy',
    });
    const kickModule = device.createShaderModule({
      code: sources.kick, label: 'verbatim capillary kick',
    });
    const energyJobs = ENERGY_ENTRIES.map((entryPoint) => {
      const job = device.createComputePipelineAsync({
        layout: energyPipelineLayout, compute: { module: energyModule, entryPoint }, label: entryPoint,
      });
      job.catch(() => {});
      return job;
    });
    const kickJob = device.createComputePipelineAsync({
      layout: kickPipelineLayout,
      compute: { module: kickModule, entryPoint: KICK_ENTRY },
      label: KICK_ENTRY,
    });
    kickJob.catch(() => {});

    const densities = allocate('capillary density', particleBytes);
    const candidate = allocate('capillary candidate', particleBytes);
    const status = allocate('capillary energy status', 16);
    const published = allocate('capillary published accel', particleBytes);
    const frozen = allocate('capillary frozen accel', particleBytes);
    const kicked = allocate('capillary kicked velocities', particleBytes);

    const validation = device.popErrorScope();
    scopeOpen = false;
    const settled = await Promise.allSettled([...energyJobs, kickJob, validation]);
    const failed = settled.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
    const scopeError = settled.at(-1).value;
    if (scopeError) throw new Error(`capillary pipeline: ${scopeError.message}`);
    const energyPipelines = settled.slice(0, 4).map((result) => result.value);
    const kickPipeline = settled[4].value;

    let dead = false;
    const bind = (layout, buffers, label) => device.createBindGroup({
      label, layout,
      entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
    const dispatch = (encoder, label, pipeline, group, lanes) => {
      const pass = encoder.beginComputePass({ label });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(workgroups(lanes));
      pass.end();
    };

    return Object.freeze({
      get capacity() { return capacity; },
      get status() {
        if (dead) throw new Error('capillary destroyed');
        return status;
      },
      get velocities() {
        if (dead) throw new Error('capillary destroyed');
        return kicked;
      },
      encode(encoder, {
        positions, velocities, frameStatus, count, dt, spacing, mass, sigma,
        epsilon = 0.05, maxVisits = 512,
      } = {}) {
        if (dead) throw new Error('capillary destroyed');
        if (!encoder || typeof encoder.copyBufferToBuffer !== 'function'
          || typeof encoder.beginComputePass !== 'function') {
          throw new TypeError('capillary encode requires a command encoder');
        }
        const energyWords = packSurfaceEnergyParameters(count, {
          spacing, mass, sigma, epsilon, maxVisits,
        });
        const kickWords = packKickParameters(count, capacity, dt);
        const need = Math.max(16, count * 16);
        assertExternal(positions, need, usage, 'positions');
        assertExternal(velocities, need, usage, 'velocities');
        assertExternal(frameStatus, 16, usage, 'frameStatus');
        if (positions.size > 512 * 16) throw new RangeError('positions exceed energy work cap');
        const aliases = new Set([positions, velocities, frameStatus, ...owned]);
        if (aliases.size !== 3 + owned.length) {
          throw new RangeError('capillary inputs alias owned or peer buffers');
        }

        const energyUniform = mappedUniform(device, usage, 'capillary energy48', energyWords);
        let kickUniform;
        try {
          kickUniform = mappedUniform(device, usage, 'capillary kick16', kickWords);
        } catch (error) {
          destroyQuiet(energyUniform);
          throw error;
        }
        try {
          const energyGroup = bind(energyLayout, [
            energyUniform, positions, densities, candidate, status, published, frozen,
          ], 'capillary energy resources');
          const kickGroup = bind(kickLayout, [
            kickUniform, velocities, published, status, kicked, frameStatus,
          ], 'capillary kick resources');
          encoder.copyBufferToBuffer(published, 0, frozen, 0, particleBytes);
          dispatch(encoder, ENERGY_ENTRIES[0], energyPipelines[0], energyGroup, 1);
          dispatch(encoder, ENERGY_ENTRIES[1], energyPipelines[1], energyGroup, Math.max(1, count));
          dispatch(encoder, ENERGY_ENTRIES[2], energyPipelines[2], energyGroup, Math.max(1, count));
          dispatch(encoder, ENERGY_ENTRIES[3], energyPipelines[3], energyGroup, capacity);
          dispatch(encoder, KICK_ENTRY, kickPipeline, kickGroup, Math.max(1, count));
          return Object.freeze({
            velocities: kicked,
            uniforms: Object.freeze([energyUniform, kickUniform]),
          });
        } catch (error) {
          destroyQuiet(energyUniform);
          destroyQuiet(kickUniform);
          throw error;
        }
      },
      destroy() {
        if (dead) return;
        dead = true;
        for (const resource of owned) destroyQuiet(resource);
        owned.length = 0;
      },
    });
  } catch (error) {
    for (const resource of owned) destroyQuiet(resource);
    owned.length = 0;
    if (scopeOpen) await device.popErrorScope().catch(() => {});
    throw error;
  }
}

export const LiquidCapillaryGpuAbi = Object.freeze({
  ENERGY_ENTRIES,
  KICK_ENTRY,
  packKickParameters,
});
