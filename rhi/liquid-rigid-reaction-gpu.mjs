import { validateBoundaryCountSnapshot } from './liquid-boundary-count-gpu.mjs';

const ENTRIES = Object.freeze([
  'clearRigidReaction',
  'reduceRigidReactionPartials',
  'accumulateRigidReaction',
  'validateRigidReaction',
  'publishRigidReaction',
]);
const ENTRY_BINDINGS = Object.freeze([
  Object.freeze([4]),
  Object.freeze([0, 1, 2, 3, 5, 6, 7]),
  Object.freeze([0, 4, 5, 6, 7]),
  Object.freeze([4, 7]),
  Object.freeze([0, 4, 7, 8]),
]);
const TYPES = Object.freeze([
  'uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage',
  'storage', 'storage', 'read-only-storage', 'storage', 'storage',
]);
const MIN_SIZES = Object.freeze([32, 16, 16, 48, 32, 16, 16, 16, 48]);
const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const WORKGROUP = 64;
const UNIFORM_BYTES = 32;
const WORKING_BYTES = 32;
const VESSEL_BYTES = 48;
const FEEDBACK_BYTES = 48;
const MAX_CAPACITY = 65536;
const quietDestroy = b => { try { b?.destroy(); } catch { /* partial cleanup */ } };

function partialGroups(bodyCount) {
  return Math.max(1, Math.ceil(bodyCount / WORKGROUP));
}

function partialBytes(capacity) {
  return 2 * Math.ceil(capacity / WORKGROUP) * 16;
}

/** Rigid reaction32: control(countF, bodyCount, countB, capacity), dt, frameId, reserved0, reserved1. */
export function packRigidReactionParameters(countF, bodyCount, countB, capacity, dt, frameId = 0) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY)
    throw new RangeError('rigid reaction capacity');
  if (!Number.isInteger(countF) || countF < 0 || countF > MAX_CAPACITY)
    throw new RangeError('rigid reaction countF');
  if (!Number.isInteger(countB) || countB < 0 || countB > capacity)
    throw new RangeError('rigid reaction countB');
  if (!Number.isInteger(bodyCount) || bodyCount < 0 || bodyCount > countB)
    throw new RangeError('rigid reaction bodyCount');
  if (countF + countB > MAX_CAPACITY) throw new RangeError('rigid reaction combined count');
  if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0)
    throw new RangeError('rigid reaction dt');
  if (dt > 0 && Math.fround(dt) === 0) throw new RangeError('rigid reaction dt underflows float32');
  if (!Number.isFinite(Math.fround(dt))) throw new RangeError('rigid reaction dt exceeds float32');
  if (!Number.isInteger(frameId) || frameId < 0 || frameId > 0xffffffff)
    throw new RangeError('rigid reaction frameId');
  const words = new Uint32Array(8);
  words[0] = countF >>> 0;
  words[1] = bodyCount >>> 0;
  words[2] = countB >>> 0;
  words[3] = capacity >>> 0;
  new Float32Array(words.buffer)[4] = Math.fround(dt);
  words[5] = frameId >>> 0;
  words[6] = 0;
  words[7] = 0;
  return words;
}

function requireSource(source) {
  if (typeof source !== 'string' || !source.trim()) throw new TypeError('rigid reaction WGSL required');
}

function mapUniform(device, usage, words) {
  const uniform = device.createBuffer({ size: UNIFORM_BYTES, usage: usage.UNIFORM, mappedAtCreation: true });
  try {
    new Uint32Array(uniform.getMappedRange()).set(words);
    uniform.unmap();
    return uniform;
  } catch (error) {
    quietDestroy(uniform);
    throw error;
  }
}

/** Bounded B-body GPU reduction + root-gated 48B feedback. No submit/upload/readback. */
export async function createLiquidRigidReactionGpu(device, source, options = {}) {
  const capacity = options.capacity;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY)
    throw new RangeError('rigid reaction capacity');
  requireSource(source);
  const dynamicCounts = options.dynamicCounts ?? false;
  if (typeof dynamicCounts !== 'boolean') throw new TypeError('rigid reaction dynamicCounts must be boolean');
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const owned = [];
  let scopeOpen = false;
  try {
    device.pushErrorScope('validation'); scopeOpen = true;
    const layouts = ENTRY_BINDINGS.map(bindings => device.createBindGroupLayout({
      entries: bindings.map(binding => ({
        binding, visibility: compute, buffer: { type: TYPES[binding], minBindingSize: MIN_SIZES[binding] },
      })),
    }));
    const pipelineLayouts = layouts.map(layout => device.createPipelineLayout({ bindGroupLayouts: [layout] }));
    const module = device.createShaderModule({ code: source, label: 'liquid rigid reaction' });
    const jobs = ENTRIES.map((entryPoint, i) => {
      const job = device.createComputePipelineAsync({
        layout: pipelineLayouts[i], compute: { module, entryPoint },
      });
      job.catch(() => {});
      return job;
    });
    const working = device.createBuffer({
      label: 'rigid reaction working impulse', size: WORKING_BYTES,
      usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC,
    });
    owned.push(working);
    const partials = device.createBuffer({
      label: 'rigid reaction partials', size: partialBytes(capacity),
      usage: usage.STORAGE | usage.COPY_SRC,
    });
    owned.push(partials);
    const feedback = device.createBuffer({
      label: 'rigid reaction feedback', size: FEEDBACK_BYTES,
      usage: usage.STORAGE | usage.COPY_SRC,
    });
    owned.push(feedback);
    const scope = device.popErrorScope(); scopeOpen = false;
    const results = await Promise.allSettled([...jobs, scope]);
    const failed = results.find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
    if (results.at(-1).value) throw Error(results.at(-1).value.message);
    const pipelines = results.slice(0, ENTRIES.length).map(r => r.value);
    let dead = false;
    const checkBuffer = (b, min, max, multiple, name) => {
      if (!b || !Number.isInteger(b.size) || b.size < min || b.size > max
        || b.size % multiple || !(b.usage & usage.STORAGE))
        throw new RangeError(`rigid reaction ${name} buffer`);
    };
    const dispatch = (encoder, index, group, groups) => {
      const pass = encoder.beginComputePass({ label: ENTRIES[index] });
      pass.setPipeline(pipelines[index]);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(groups);
      pass.end();
    };
    const bind = (index, buffers, sizes = {}) => device.createBindGroup({
      layout: layouts[index],
      entries: ENTRY_BINDINGS[index].map(binding => ({
        binding, resource: {
          buffer: buffers[binding],
          ...(sizes[binding] ? { size: sizes[binding] } : {}),
        },
      })),
    });
    return Object.freeze({
      capacity,
      get feedback() {
        if (dead) throw Error('rigid reaction destroyed');
        return feedback;
      },
      beginFrame(encoder, { countSnapshot } = {}) {
        if (dead) throw Error('rigid reaction destroyed');
        if (!encoder || typeof encoder.beginComputePass !== 'function')
          throw new TypeError('rigid reaction encoder');
        if (countSnapshot !== undefined)
          throw new RangeError('rigid reaction countSnapshot requires encodeAccumulate');
        const group = bind(0, { 4: working });
        dispatch(encoder, 0, group, 1);
        return Object.freeze({ uniforms: Object.freeze([]) });
      },
      encodeAccumulate(encoder, {
        positions, forces, vessel, countF, countB, bodyCount, dt, energyStatus, frameStatus,
        countSnapshot,
      } = {}) {
        if (dead) throw Error('rigid reaction destroyed');
        if (!encoder || typeof encoder.beginComputePass !== 'function')
          throw new TypeError('rigid reaction encoder');
        const words = packRigidReactionParameters(countF, bodyCount, countB, capacity, dt, 0);
        const combined = countF + countB;
        checkBuffer(positions, Math.max(16, countB * 16), capacity * 16, 16, 'positions');
        checkBuffer(forces, Math.max(16, combined * 16), MAX_CAPACITY * 16, 16, 'forces');
        checkBuffer(vessel, VESSEL_BYTES, VESSEL_BYTES, 16, 'vessel');
        checkBuffer(energyStatus, 16, Infinity, 16, 'energyStatus');
        checkBuffer(frameStatus, 16, Infinity, 16, 'frameStatus');
        const peers = [positions, forces, vessel, energyStatus, frameStatus, ...owned];
        if (new Set(peers).size !== peers.length)
          throw new RangeError('rigid reaction aliased buffers');
        if (dynamicCounts) {
          if (countSnapshot === undefined)
            throw new RangeError('rigid reaction dynamicCounts requires countSnapshot');
          if (typeof encoder.copyBufferToBuffer !== 'function') throw new TypeError('rigid reaction encoder');
        } else if (countSnapshot !== undefined)
          throw new RangeError('rigid reaction countSnapshot requires dynamicCounts');
        const snapshotBuffer = dynamicCounts
          ? validateBoundaryCountSnapshot(countSnapshot, usage, peers) : undefined;
        if (snapshotBuffer && (countSnapshot.countF !== countF
          || countSnapshot.boundaryCapacity !== countB))
          throw new RangeError('rigid reaction countSnapshot counts');
        const groups = partialGroups(bodyCount);
        const uniform = device.createBuffer({
          size: UNIFORM_BYTES,
          usage: dynamicCounts ? usage.UNIFORM | usage.COPY_DST : usage.UNIFORM,
          mappedAtCreation: true,
        });
        try {
          new Uint32Array(uniform.getMappedRange()).set(words);
          uniform.unmap();
          const buffers = {
            0: uniform, 1: positions, 2: forces, 3: vessel, 4: working,
            5: partials, 6: energyStatus, 7: frameStatus,
          };
          const sizes = {
            1: Math.max(16, countB * 16),
            2: Math.max(16, combined * 16),
            3: VESSEL_BYTES,
            5: 2 * groups * 16,
          };
          const reduceGroup = bind(1, buffers, sizes);
          const accumGroup = bind(2, buffers, sizes);
          if (snapshotBuffer) encoder.copyBufferToBuffer(snapshotBuffer, 4, uniform, 8, 4);
          dispatch(encoder, 1, reduceGroup, groups);
          dispatch(encoder, 2, accumGroup, 1);
          return Object.freeze({ uniforms: Object.freeze([uniform]) });
        } catch (error) { quietDestroy(uniform); throw error; }
      },
      encodeValidate(encoder, { frameStatus, countSnapshot } = {}) {
        if (dead) throw Error('rigid reaction destroyed');
        if (!encoder || typeof encoder.beginComputePass !== 'function')
          throw new TypeError('rigid reaction encoder');
        if (countSnapshot !== undefined)
          throw new RangeError('rigid reaction countSnapshot requires encodeAccumulate');
        checkBuffer(frameStatus, 16, Infinity, 16, 'frameStatus');
        if (new Set([frameStatus, ...owned]).size !== 1 + owned.length)
          throw new RangeError('rigid reaction aliased buffers');
        const group = bind(3, { 4: working, 7: frameStatus });
        dispatch(encoder, 3, group, 1);
        return Object.freeze({ uniforms: Object.freeze([]) });
      },
      encodePublish(encoder, { frameStatus, frameId, countSnapshot } = {}) {
        if (dead) throw Error('rigid reaction destroyed');
        if (!encoder || typeof encoder.beginComputePass !== 'function')
          throw new TypeError('rigid reaction encoder');
        if (countSnapshot !== undefined)
          throw new RangeError('rigid reaction countSnapshot requires encodeAccumulate');
        if (!Number.isInteger(frameId) || frameId < 1 || frameId > 0xffffffff)
          throw new RangeError('rigid reaction frameId');
        checkBuffer(frameStatus, 16, Infinity, 16, 'frameStatus');
        if (new Set([frameStatus, ...owned]).size !== 1 + owned.length)
          throw new RangeError('rigid reaction aliased buffers');
        const words = packRigidReactionParameters(0, 0, 0, capacity, 0, frameId);
        const uniform = mapUniform(device, usage, words);
        try {
          const group = bind(4, { 0: uniform, 4: working, 7: frameStatus, 8: feedback });
          dispatch(encoder, 4, group, 1);
          return Object.freeze({ uniforms: Object.freeze([uniform]) });
        } catch (error) { quietDestroy(uniform); throw error; }
      },
      destroy() {
        if (dead) return;
        dead = true;
        for (const b of owned) quietDestroy(b);
      },
    });
  } catch (error) {
    for (const b of owned) quietDestroy(b);
    if (scopeOpen) await device.popErrorScope().catch(() => {});
    throw error;
  }
}

export const LiquidRigidReactionGpuAbi = Object.freeze({
  FEEDBACK_VERSION: 1,
  MOMENT_REFERENCE: 'solver-origin-v1',
  ENTRIES,
  ENTRY_BINDINGS,
  UNIFORM_BYTES,
  WORKING_BYTES,
  VESSEL_BYTES,
  FEEDBACK_BYTES,
  packRigidReactionParameters,
  partialGroups,
  partialBytes,
});
