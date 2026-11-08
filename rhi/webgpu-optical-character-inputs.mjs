import { CHARACTER_PREVIOUS_GEOMETRY_ABI as abi } from '../engine/character/previous-geometry.mjs';
import { packOpticalMotionFrame } from '../engine/render/optical-motion-frame.mjs';

function snapshot(pose) {
  if (!pose || typeof pose !== 'object' || typeof pose.previousValid !== 'boolean') throw TypeError('Optical pose required');
  const packet = pose.previousGeometry, original = packet?.data;
  if (!(original instanceof Uint32Array) || original.buffer instanceof SharedArrayBuffer
    || original.byteLength < 64 || original.byteLength > abi.maxBytes) throw TypeError('Owned geometry packet required');
  const data = original.slice();
  const [magic, version, vertices, triangles, positions, indices, words, generation, topologyId] = data;
  if (magic !== abi.magic || version !== abi.version || vertices < 1 || vertices > abi.maxVertices
    || triangles < 1 || triangles > abi.maxTriangles || positions !== 16 || indices !== 16 + vertices * 3
    || words !== indices + triangles * 3 || words !== data.length || data.slice(9, 16).some(v => v !== 0))
    throw RangeError('Geometry header bounds');
  if (!Number.isInteger(pose.generation) || pose.generation < 1 || pose.generation > 0xfffffffe
    || !Number.isInteger(pose.previousGeneration) || pose.previousGeneration !== pose.generation - 1
    || generation !== pose.previousGeneration) throw RangeError('Geometry generation mismatch');
  if (packet.vertexCount !== vertices || packet.triangleCount !== triangles || packet.topologyId !== topologyId
    || packet.uploadBytes !== indices * 4) throw RangeError('Geometry metadata mismatch');
  if (!new Float32Array(data.buffer, 64, vertices * 3).every(Number.isFinite)) throw RangeError('Nonfinite geometry positions');
  let hash = Math.imul(2166136261 ^ vertices, 16777619) >>> 0;
  for (let i = indices; i < words; i++) {
    if (data[i] >= vertices) throw RangeError('Geometry index bounds');
    hash = Math.imul(hash ^ data[i], 16777619) >>> 0;
  }
  if (hash !== topologyId) throw RangeError('Geometry topology hash mismatch');
  return { data, vertices, indices, generation: pose.generation, uploadBytes: indices * 4,
    policy: packOpticalMotionFrame({ currentGeneration: pose.generation, previousGeneration: generation,
      topologyId, enabled: pose.previousValid }) };
}

/** CPU command ownership only. afterSubmit requires an actual prior queue submit;
 * neither that assertion nor queue completion observes submission validation. */
export function createWebGPUOpticalCharacterInputs({ device, maxBytes = 16 * 1024 ** 2, maxInFlightFrames = 3 } = {}) {
  if (typeof device?.queue?.onSubmittedWorkDone !== 'function' || !Number.isSafeInteger(maxBytes) || maxBytes < 1
    || !Number.isInteger(maxInFlightFrames) || maxInFlightFrames < 1 || maxInFlightFrames > 3)
    throw TypeError('Invalid optical character owner options');
  const slots = [], jobs = new Set();
  let enabled = false, closed = false, changing = false, lost = false, failure = null, pending = null;
  let topology = null, reservedBytes = 0, lastGeneration = 0, fenceFailed = false;
  const live = () => { if (closed || lost || changing || failure) throw Error('Optical character owner unavailable/failed'); };
  function cleanup(targets = slots) {
    const errors = [];
    for (const slot of targets) for (const key of ['geometry', 'policy']) if (slot[key]) {
      try { slot[key].destroy(); slot[key] = null; } catch (error) { errors.push(error); }
    }
    if (lost) { slots.length = 0; reservedBytes = 0; topology = null; return; }
    if (errors.length) { failure = new AggregateError(errors, 'Optical character cleanup failed'); throw failure; }
    for (const slot of [...targets]) { const i = slots.indexOf(slot); if (i >= 0) slots.splice(i, 1); }
    if (!slots.length) { reservedBytes = 0; topology = null; }
  }
  const lossCompletion = typeof device.lost?.then === 'function' ? Promise.resolve(device.lost).then(() => {
    lost = true; enabled = false; pending = null; cleanup(); jobs.clear();
  }, () => new Promise(() => {})) : new Promise(() => {});
  lossCompletion.catch(() => {});
  function queueFence() {
    let completion;
    try {
      completion = device.queue.onSubmittedWorkDone();
      if (!completion || typeof completion.then !== 'function') throw TypeError('Queue fence promise required');
    } catch (error) { completion = Promise.reject(error); }
    const fence = Promise.resolve(completion).catch(error => {
      failure = error; fenceFailed = true; throw error;
    });
    fence.catch(() => {}); return fence;
  }
  async function drain() {
    if (lost || !slots.length) return;
    if (fenceFailed) throw failure;
    // writeBuffer enqueues work even when its encoded consumer is discarded.
    // Capture a NEW fence now, not just the fences of submitted tickets.
    const fresh = queueFence();
    await Promise.race([Promise.all([...jobs, fresh]), lossCompletion]);
  }
  async function prepare({ enabled: next = false } = {}) {
    live(); if (typeof next !== 'boolean') throw TypeError('Explicit optical character demand required');
    if (next) { enabled = true; return true; }
    if (pending) throw Error('Optical character ticket pending');
    changing = true;
    try {
      await drain(); cleanup(); enabled = false; return false;
    } finally { changing = false; }
  }
  function stage({ encoder, pose, staticWorld = false, spheres = false } = {}) {
    live(); if (!enabled || pending) throw Error('Optical character disabled or ticket pending');
    if (!encoder || typeof encoder !== 'object' || typeof staticWorld !== 'boolean' || typeof spheres !== 'boolean')
      throw TypeError('Encoder and explicit optical policy required');
    const value = snapshot(pose);
    value.policy[3] |= (staticWorld ? 2 : 0) | (spheres ? 4 : 0);
    if (value.generation <= lastGeneration) throw RangeError('Stale submitted optical generation');
    if (topology && (topology.vertices !== value.vertices || topology.indices.length !== value.data.length - value.indices
      || topology.indices.some((v, i) => v !== value.data[value.indices + i]))) throw RangeError('Optical topology changed before Off');
    const reservation = (value.data.byteLength + 16) * maxInFlightFrames;
    if (reservation > maxBytes || value.data.byteLength > (device.limits?.maxStorageBufferBindingSize ?? Infinity)
      || value.data.byteLength > (device.limits?.maxBufferSize ?? Infinity) || 16 > (device.limits?.maxBufferSize ?? Infinity))
      throw RangeError('Optical character buffer budget/limits');
    let slot = slots.find(s => !s.busy);
    if (!slot && slots.length >= maxInFlightFrames) throw Error('Optical character inflight limit');
    if (!slot) {
      slot = { geometry: null, policy: null, busy: false, initialized: false }; slots.push(slot);
      reservedBytes = reservation;
      try {
        const allocate = descriptor => {
          const buffer = device.createBuffer(descriptor);
          // Do not take ownership of an aliased allocation: it may still be in flight.
          if (!buffer || slots.some(s => s.geometry === buffer || s.policy === buffer))
            throw Error('Optical buffer allocation alias');
          return buffer;
        };
        slot.geometry = allocate({ label: 'optical previous geometry', size: value.data.byteLength,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        slot.policy = allocate({ label: 'optical character policy', size: 16,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      } catch (error) {
        failure = error;
        // Retain partial allocations until dispose captures a fresh queue fence.
        throw error;
      }
    }
    try {
      device.queue.writeBuffer(slot.geometry, 0, value.data, 0, slot.initialized ? value.uploadBytes / 4 : value.data.length);
      device.queue.writeBuffer(slot.policy, 0, value.policy);
    } catch (error) { failure = error; throw error; }
    topology ??= { vertices: value.vertices, indices: value.data.slice(value.indices) };
    slot.initialized = true; slot.busy = true;
    let ticket;
    const check = () => { live(); if (pending !== ticket) throw Error('Stale optical character ticket'); };
    ticket = Object.freeze({ previousGeometryBuffer: slot.geometry, guidePolicyBuffer: slot.policy,
      discard() { check(); pending = null; slot.busy = false; },
      afterSubmit(actualEncoder) {
        check(); if (actualEncoder !== encoder) throw Error('Optical character encoder mismatch');
        pending = null; lastGeneration = value.generation;
        let job;
        job = queueFence().then(() => {
          if (!failure) slot.busy = false;
        }, error => { failure = error; fenceFailed = true; throw error; }).finally(() => jobs.delete(job));
        jobs.add(job); job.catch(() => {}); return job;
      } });
    pending = ticket; return ticket;
  }
  async function dispose() {
    if (closed && !slots.length) return;
    closed = true; enabled = false; pending = null;
    await drain();
    cleanup();
  }
  return Object.freeze({ prepare, stage, dispose, getStatus: () => Object.freeze({ enabled, closed, lost,
    ready: enabled && !closed && !changing && !failure && !lost, pending: !!pending, failed: !!failure,
    slots: slots.length, inFlight: jobs.size, reservedBytes, bytes: slots.reduce((n, s) => n + (s.geometry?.size ?? 0) + (s.policy ? 16 : 0), 0),
    lastSubmittedGeneration: lastGeneration, submissionValidation: 'not-observed' }) });
}
