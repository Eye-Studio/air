import { validateBoundaryCountSnapshot } from './liquid-boundary-count-gpu.mjs';

const ENTRY = 'poseBoundarySamples';
const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const WORKGROUP = 64;
const UNIFORM_BYTES = 16;
const VESSEL_BYTES = 48;
const MAX_CAPACITY = 65536;
const quietDestroy = b => { try { b?.destroy(); } catch { /* partial cleanup */ } };

/** Frozen pose16: count, bodyCount, capacity, reserved0. */
export function packBoundaryPoseParameters(count, bodyCount, capacity) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY)
    throw new RangeError('boundary pose capacity');
  if (!Number.isInteger(count) || count < 0 || count > capacity)
    throw new RangeError('boundary pose count');
  if (!Number.isInteger(bodyCount) || bodyCount < 0 || bodyCount > count)
    throw new RangeError('boundary pose bodyCount');
  const words = new Uint32Array(4);
  words[0] = count >>> 0;
  words[1] = bodyCount >>> 0;
  words[2] = capacity >>> 0;
  words[3] = 0;
  return words;
}

function requireSource(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${label} WGSL required`);
}

/** Private rigid pose of authored glass-local + floor samples. Caller owns inputs, fences and submission. */
export async function createLiquidBoundaryPoseGpu(device, sources = {}, options = {}) {
  const capacity = options.capacity;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY)
    throw new RangeError('boundary pose capacity');
  requireSource(sources.contact, 'boundary pose contact');
  requireSource(sources.pose, 'boundary pose');
  const dynamicCounts = options.dynamicCounts ?? false;
  if (typeof dynamicCounts !== 'boolean') throw new TypeError('boundary pose dynamicCounts must be boolean');
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const code = `${sources.contact}\n${sources.pose}`;
  const owned = [];
  let scopeOpen = false;
  try {
    device.pushErrorScope('validation'); scopeOpen = true;
    const types = ['uniform', 'read-only-storage', 'read-only-storage', 'storage', 'storage'];
    const sizes = [UNIFORM_BYTES, 16, VESSEL_BYTES, 16, 16];
    const layout = device.createBindGroupLayout({ entries: types.map((type, binding) => ({
      binding, visibility: compute, buffer: { type, minBindingSize: sizes[binding] },
    })) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const module = device.createShaderModule({ code, label: 'verbatim contact + boundary pose' });
    const job = device.createComputePipelineAsync({
      layout: pipelineLayout, compute: { module, entryPoint: ENTRY },
    });
    job.catch(() => {});
    const posed = device.createBuffer({
      label: 'boundary posed samples', size: capacity * 16,
      usage: usage.STORAGE | usage.COPY_SRC,
    });
    owned.push(posed);
    const scope = device.popErrorScope(); scopeOpen = false;
    const results = await Promise.allSettled([job, scope]);
    const failed = results.find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
    if (results.at(-1).value) throw Error(results.at(-1).value.message);
    const pipeline = results[0].value;
    let dead = false;
    const checkBuffer = (b, min, max, multiple, name) => {
      if (!b || !Number.isInteger(b.size) || b.size < min || b.size > max
        || b.size % multiple || !(b.usage & usage.STORAGE))
        throw new RangeError(`boundary pose ${name} buffer`);
    };
    return Object.freeze({
      capacity,
      get positions() { if (dead) throw Error('boundary pose destroyed'); return posed; },
      encode(encoder, { positions, vessel, frameStatus, count, bodyCount, countSnapshot } = {}) {
        if (dead) throw Error('boundary pose destroyed');
        if (!encoder || typeof encoder.beginComputePass !== 'function')
          throw new TypeError('boundary pose encoder');
        const words = packBoundaryPoseParameters(count, bodyCount, capacity);
        checkBuffer(positions, Math.max(16, count * 16), capacity * 16, 16, 'positions');
        checkBuffer(vessel, VESSEL_BYTES, VESSEL_BYTES, 16, 'vessel');
        checkBuffer(frameStatus, 16, Infinity, 16, 'frameStatus');
        const peers = [positions, vessel, frameStatus, ...owned];
        if (new Set(peers).size !== peers.length)
          throw new RangeError('boundary pose aliased buffers');
        if (dynamicCounts) {
          if (countSnapshot === undefined) throw new RangeError('boundary pose dynamicCounts requires countSnapshot');
          if (typeof encoder.copyBufferToBuffer !== 'function') throw new TypeError('boundary pose encoder');
        } else if (countSnapshot !== undefined)
          throw new RangeError('boundary pose countSnapshot requires dynamicCounts');
        const snapshotBuffer = dynamicCounts
          ? validateBoundaryCountSnapshot(countSnapshot, usage, peers) : undefined;
        if (snapshotBuffer && countSnapshot.boundaryCapacity !== count)
          throw new RangeError('boundary pose countSnapshot capacity');
        const uniform = device.createBuffer({
          size: UNIFORM_BYTES,
          usage: dynamicCounts ? usage.UNIFORM | usage.COPY_DST : usage.UNIFORM,
          mappedAtCreation: true,
        });
        try {
          new Uint32Array(uniform.getMappedRange()).set(words); uniform.unmap();
          const buffers = [uniform, positions, vessel, posed, frameStatus];
          const group = device.createBindGroup({ layout,
            entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer,
              ...(binding === 1 ? { size: Math.max(16, count * 16) } : binding === 2 ? { size: VESSEL_BYTES } : {}) },
            })) });
          if (snapshotBuffer) encoder.copyBufferToBuffer(snapshotBuffer, 4, uniform, 0, 4);
          const pass = encoder.beginComputePass({ label: ENTRY });
          pass.setPipeline(pipeline); pass.setBindGroup(0, group);
          pass.dispatchWorkgroups(Math.max(1, Math.ceil(count / WORKGROUP))); pass.end();
          return Object.freeze({ positions: posed, uniforms: Object.freeze([uniform]) });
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

export const LiquidBoundaryPoseGpuAbi = Object.freeze({
  ENTRY,
  UNIFORM_BYTES,
  VESSEL_BYTES,
  packBoundaryPoseParameters,
});
