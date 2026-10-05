import { validateBoundaryCountSnapshot } from './liquid-boundary-count-gpu.mjs';
import { specializeDynamicBoundaryKick } from '../engine/water/boundary-dynamic-count-source.mjs';
import { specializeImplicitFloorKick } from '../engine/water/implicit-floor-kick-source.mjs';
import { IMPLICIT_FLOOR_MAX_REAL } from '../engine/water/implicit-floor-parameters.mjs';

const KICK_ENTRY = 'kickBoundaryForce';
const PUBLISH_ENTRY = 'publishBoundaryKick';
const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const quietDestroy = b => { try { b?.destroy(); } catch { /* partial cleanup */ } };

const DEFAULT_BINDINGS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8]);
const IMPLICIT_BINDINGS = Object.freeze([0, 1, 2, 3, 4, 6, 7, 8]);
const DEFAULT_TYPES = Object.freeze([
  'uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage',
  'read-only-storage', 'read-only-storage', 'storage', 'storage', 'storage',
]);
const IMPLICIT_TYPES = Object.freeze([
  'uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage',
  'read-only-storage', 'storage', 'storage', 'storage',
]);

/** Frozen kick32: countF, countB, capacity, maxEdges, dt, mass kg, 0, 0. */
export function packBoundaryKickParameters(countF, countB, capacity, dt, mass, maxEdges = 16000000) {
  if (!Number.isInteger(countF) || countF < 0 || countF > capacity)
    throw new RangeError('boundary kick countF');
  if (!Number.isInteger(countB) || countB < 0 || countB > capacity)
    throw new RangeError('boundary kick countB');
  const count = countF + countB;
  if (!Number.isInteger(count) || count > capacity)
    throw new RangeError('boundary kick combined count');
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 65536)
    throw new RangeError('boundary kick capacity');
  if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0 || dt > 1)
    throw new RangeError('boundary kick dt');
  if (dt > 0 && Math.fround(dt) === 0) throw new RangeError('boundary kick dt underflows float32');
  if (!Number.isFinite(mass) || Math.fround(mass) < 2 ** -126 || !Number.isFinite(Math.fround(mass)))
    throw new RangeError('boundary kick normal positive fluid mass');
  if (!Number.isInteger(maxEdges) || maxEdges < 1 || maxEdges > 16000000)
    throw new RangeError('boundary kick edge budget');
  const words = new Uint32Array(8);
  words[0] = countF >>> 0;
  words[1] = countB >>> 0;
  words[2] = capacity >>> 0;
  words[3] = maxEdges;
  new Float32Array(words.buffer)[4] = Math.fround(dt);
  new Float32Array(words.buffer)[5] = Math.fround(mass);
  return words;
}

/** Force N -> distinct fluid velocities. Caller owns inputs, fences and submission. */
export async function createLiquidBoundaryKickGpu(device, source, options = {}) {
  const capacity = options.capacity;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 65536)
    throw new RangeError('boundary kick capacity');
  if (typeof source !== 'string' || !source.trim())
    throw new TypeError('boundary kick WGSL required');
  const dynamicCounts = options.dynamicCounts ?? false;
  if (typeof dynamicCounts !== 'boolean') throw new TypeError('boundary kick dynamicCounts must be boolean');
  const implicitFloorProof = options.implicitFloorProof ?? false;
  if (typeof implicitFloorProof !== 'boolean')
    throw new TypeError('boundary kick implicitFloorProof must be boolean');
  if (implicitFloorProof && dynamicCounts)
    throw new RangeError('boundary kick implicitFloorProof incompatible with dynamicCounts');
  if (implicitFloorProof && capacity > IMPLICIT_FLOOR_MAX_REAL)
    throw new RangeError('boundary kick implicitFloorProof capacity');
  const code = implicitFloorProof ? specializeImplicitFloorKick(source)
    : dynamicCounts ? specializeDynamicBoundaryKick(source) : source;
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const bindings = implicitFloorProof ? IMPLICIT_BINDINGS : DEFAULT_BINDINGS;
  const types = implicitFloorProof ? IMPLICIT_TYPES : DEFAULT_TYPES;
  const owned = [];
  let scopeOpen = false;
  try {
    device.pushErrorScope('validation'); scopeOpen = true;
    const layout = device.createBindGroupLayout({ entries: types.map((type, i) => {
      const binding = bindings[i];
      return {
        binding, visibility: compute,
        buffer: { type, minBindingSize: binding === 0 ? 32 : binding === 5 ? 4 : 16 },
      };
    }) });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const module = device.createShaderModule({ code, label: 'shared boundary force N kick' });
    const jobs = [KICK_ENTRY, PUBLISH_ENTRY].map(entryPoint => {
      const job = device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } });
      job.catch(() => {}); return job;
    });
    const kicked = device.createBuffer({
      label: 'boundary kicked velocities', size: capacity * 16,
      usage: usage.STORAGE | usage.COPY_SRC,
    });
    owned.push(kicked);
    const candidate = device.createBuffer({ label: 'boundary private kicked velocities',
      size: capacity * 16, usage: usage.STORAGE });
    owned.push(candidate);
    const scope = device.popErrorScope(); scopeOpen = false;
    const results = await Promise.allSettled([...jobs, scope]);
    const failed = results.find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
    if (results.at(-1).value) throw Error(results.at(-1).value.message);
    const pipelines = results.slice(0, 2).map(r => r.value);
    let dead = false;
    const checkBuffer = (b, min, max, multiple, name) => {
      if (!b || !Number.isInteger(b.size) || b.size < min || b.size > max
        || b.size % multiple || !(b.usage & usage.STORAGE))
        throw new RangeError(`boundary kick ${name} buffer`);
    };
    return Object.freeze({
      capacity,
      get velocities() { if (dead) throw Error('boundary kick destroyed'); return kicked; },
      encode(encoder, { countF, countB, dt, mass, maxEdges, positions, velocities, forces, status, offsets, frameStatus,
        countSnapshot } = {}) {
        if (dead) throw Error('boundary kick destroyed');
        if (!encoder || typeof encoder.beginComputePass !== 'function')
          throw new TypeError('boundary kick encoder');
        const words = packBoundaryKickParameters(countF, countB, capacity, dt, mass, maxEdges);
        const count = countF + countB;
        const particleBytes = capacity * 16;
        checkBuffer(positions, particleBytes, particleBytes, 16, 'positions');
        checkBuffer(velocities, particleBytes, particleBytes, 16, 'velocities');
        checkBuffer(forces, particleBytes, particleBytes, 16, 'forces');
        checkBuffer(status, 16, 16, 16, 'status');
        if (implicitFloorProof) {
          if (offsets !== undefined) throw new RangeError('boundary kick implicitFloorProof rejects offsets');
        } else {
          checkBuffer(offsets, (count + 1) * 4, (capacity + 1) * 4, 4, 'offsets');
        }
        checkBuffer(frameStatus, 16, Infinity, 16, 'frameStatus');
        const peers = implicitFloorProof
          ? [positions, velocities, forces, status, frameStatus, ...owned]
          : [positions, velocities, forces, status, offsets, frameStatus, ...owned];
        if (new Set(peers).size !== peers.length)
          throw new RangeError('boundary kick aliased buffers');
        if (dynamicCounts) {
          if (countSnapshot === undefined) throw new RangeError('boundary kick dynamicCounts requires countSnapshot');
          if (typeof encoder.copyBufferToBuffer !== 'function') throw new TypeError('boundary kick encoder');
        } else if (countSnapshot !== undefined)
          throw new RangeError('boundary kick countSnapshot requires dynamicCounts');
        const snapshotBuffer = dynamicCounts
          ? validateBoundaryCountSnapshot(countSnapshot, usage, peers) : undefined;
        const uniform = device.createBuffer({ size: 32,
          usage: dynamicCounts ? usage.UNIFORM | usage.COPY_DST : usage.UNIFORM, mappedAtCreation: true });
        try {
          new Uint32Array(uniform.getMappedRange()).set(words); uniform.unmap();
          const buffers = implicitFloorProof
            ? [uniform, positions, velocities, forces, status, kicked, frameStatus, candidate]
            : [uniform, positions, velocities, forces, status, offsets, kicked, frameStatus, candidate];
          const group = device.createBindGroup({ layout,
            entries: buffers.map((buffer, i) => {
              const binding = bindings[i];
              return { binding, resource: { buffer,
                ...(binding === 5 ? { size: (count + 1) * 4 } : {}) } };
            }) });
          if (snapshotBuffer) encoder.copyBufferToBuffer(snapshotBuffer, 4, uniform, 4, 4);
          for (const [i, label] of [KICK_ENTRY, PUBLISH_ENTRY].entries()) {
            const pass = encoder.beginComputePass({ label });
            pass.setPipeline(pipelines[i]); pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(Math.ceil(capacity / 64)); pass.end();
          }
          return Object.freeze({ velocities: kicked, forces, uniforms: Object.freeze([uniform]) });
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

export const LiquidBoundaryKickGpuAbi = Object.freeze({
  KICK_ENTRY,
  PUBLISH_ENTRY,
  UNIFORM_BYTES: 32,
  packBoundaryKickParameters,
});
