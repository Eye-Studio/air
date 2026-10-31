import { createPrimaryGlassDemandConfig, createPrimaryTransmissionObservationClassifierWGSL } from '../shaders/webgpu/primary-glass-demand.mjs';

export async function prepareTransmissionDemandObserver({ device, source, functionRange, pipelineCache, assertOpen = () => {} }) {
  if (typeof pipelineCache?.getCompute !== 'function') throw TypeError('Transmission observer pipeline cache required');
  assertOpen();
  const code = createPrimaryTransmissionObservationClassifierWGSL(source, functionRange);
  const visibility = globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const layout = Object.freeze({ entries: Object.freeze([
    Object.freeze({ binding: 0, visibility, buffer: Object.freeze({ type: 'uniform', minBindingSize: 48 }) }),
    Object.freeze({ binding: 3, visibility, buffer: Object.freeze({ type: 'storage' }) }),
    Object.freeze({ binding: 1, visibility, storageTexture: Object.freeze({ access: 'read-only', format: 'rgba32float', viewDimension: '2d' }) }),
    Object.freeze({ binding: 2, visibility, storageTexture: Object.freeze({ access: 'read-only', format: 'rgba16float', viewDimension: '2d' }) }),
  ]) });
  const classifier = await pipelineCache.getCompute(device, { code, entryPoint: 'primaryGlassDemandMain', bindGroups: [layout], assertOpen });
  assertOpen();
  if (typeof classifier?.getBindGroupLayout !== 'function') throw TypeError('Transmission observer classifier pipeline required');
  return Object.freeze({ classifier });
}

/** Observe only preparation demand. A negative is NEVER a rendering certificate.
 * Caller encodes every expected primary view BEFORE raster GBuffer rewrites,
 * calls afterSubmit only after successful submission, and discards aborted encoders.
 * Expected slots are exactly 0..expectedViews-1 (maximum eight).
 * encodeView takes {slot,hit0,hit2,...createPrimaryGlassDemandConfig dimensions}.
 * onObservation(boolean,{unknown,reason,...}) runs once after all maps settle.
 * Marker2 plus queue-written poison detect omitted/invalid encoder work. The
 * callback is synchronous/non-awaited; a throw rejects afterSubmit after cleanup.
 * busy samples must be skipped, not queued. No queue wait or borrowed destruction.
 */
export function createTransmissionDemandObserver({ device, runtime, onObservation, timeoutMs = 15000 }) {
  if (!device || typeof runtime?.classifier?.getBindGroupLayout !== 'function' || typeof onObservation !== 'function'
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15000)
    throw TypeError('Transmission observer dependencies/timeout');
  const slots = new Map(), usedEncoders = new WeakSet();
  let active = null, closed = false, closing = null, serial = 0;
  // Exclusive delivered-callback categories; unknown still requests preparation.
  // Cached snapshots allocate only on delivery, never on status polling. Counts
  // saturate at u32 max; only the latest bounded, detached details are retained.
  let status = Object.freeze({ completed: 0, negative: 0, positive: 0, unknown: 0, last: null });
  const destroy = entry => { for (const buffer of entry.buffers) buffer.destroy(); };
  const unknown = (sample, reason) => { sample.unknown = true; sample.reasons.push(String(reason)); };
  const open = () => { if (closed) throw Error('Transmission observer closed'); };
  function beginSample(encoder, expectedViews) {
    open();
    if (active) throw Error('Transmission observer busy');
    if (!encoder || typeof encoder !== 'object' || typeof encoder.clearBuffer !== 'function'
      || typeof encoder.beginComputePass !== 'function' || typeof encoder.copyBufferToBuffer !== 'function'
      || usedEncoders.has(encoder) || !Number.isSafeInteger(expectedViews) || expectedViews < 1 || expectedViews > 8)
      throw Error('Transmission observer encoder/view count');
    usedEncoders.add(encoder);
    active = { encoder, expectedViews, id: ++serial, entries: new Map(), unknown: false, reasons: [], cancelled: false, mapping: false };
  }
  function encodeView({ slot, hit0, hit2, encoder, ...dimensions }) {
    open(); const sample = active;
    if (!sample || sample.mapping) throw Error('Transmission observer requires encoding sample');
    try {
      if (!Number.isSafeInteger(slot) || slot < 0 || slot >= sample.expectedViews || sample.entries.has(slot)
        || !hit0 || !hit2 || encoder !== undefined && encoder !== sample.encoder)
        throw Error('Transmission observer slot/encoder/view');
      const config = createPrimaryGlassDemandConfig(dimensions);
      const limits = device.limits ?? {};
      if (Math.max(48, config.demandBytes) > (limits.maxBufferSize ?? 256 * 1024 * 1024)
        || config.demandBytes > (limits.maxStorageBufferBindingSize ?? 128 * 1024 * 1024)
        || 48 > (limits.maxUniformBufferBindingSize ?? 65536)
        || Math.max(dimensions.targetWidth, dimensions.targetHeight) > (limits.maxTextureDimension2D ?? 16384)
        || config.classifierWorkgroups.some(n => n > (limits.maxComputeWorkgroupsPerDimension ?? 65535))
        || (limits.maxStorageTexturesPerShaderStage ?? 4) < 2 || (limits.maxStorageBuffersPerShaderStage ?? 8) < 1
        || (limits.maxUniformBuffersPerShaderStage ?? 12) < 1) throw Error('Transmission observer device limits');
      let entry = slots.get(slot);
      if (!entry || entry.hit0 !== hit0 || entry.hit2 !== hit2
        || entry.words.some((value, i) => value !== config.uniforms[i])) {
        const made = [];
        const buffer = descriptor => { const b = device.createBuffer(descriptor); made.push(b); return b; };
        let next;
        try {
          const uniform = buffer({ label: 'transmission-observer-view', size: 48, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true });
          new Uint32Array(uniform.getMappedRange()).set(config.uniforms); uniform.unmap();
          const demand = buffer({ label: 'transmission-observer-demand', size: config.demandBytes,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
          const readback = buffer({ label: 'transmission-observer-readback', size: config.demandBytes,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
          const group = device.createBindGroup({ layout: runtime.classifier.getBindGroupLayout(0), entries: [
            { binding: 0, resource: { buffer: uniform } }, { binding: 3, resource: { buffer: demand } },
            { binding: 1, resource: hit0 }, { binding: 2, resource: hit2 },
          ] });
          next = { buffers: made, uniform, demand, readback, group, words: config.uniforms.slice(), hit0, hit2, bytes: config.demandBytes };
        } catch (error) { for (const b of made) b.destroy(); throw error; }
        if (entry) destroy(entry); // No sample/mapping can overlap this replacement.
        slots.set(slot, next); entry = next;
      }
      sample.entries.set(slot, entry);
      // Independent queue work: an invalid/omitted sampled encoder must not
      // expose a previous successful negative readback as fresh evidence.
      device.queue.writeBuffer(entry.readback, 0, Uint32Array.of(0xffffffff));
      sample.encoder.clearBuffer(entry.demand);
      const pass = sample.encoder.beginComputePass({ label: 'transmission-demand-observe' });
      try { pass.setPipeline(runtime.classifier); pass.setBindGroup(0, entry.group); pass.dispatchWorkgroups(...config.classifierWorkgroups); }
      finally { pass.end(); }
      sample.encoder.copyBufferToBuffer(entry.demand, 0, entry.readback, 0, entry.bytes);
    } catch (error) { unknown(sample, error?.message ?? error); throw error; }
  }
  function cancel(sample) {
    sample.cancelled = true;
    // unmap also cancels pending mapAsync; never destroy a sibling still mapping.
    if (sample.mapping) for (const entry of sample.entries.values()) {
      try { entry.readback.unmap(); } catch { /* Continue draining siblings. */ }
    }
    else if (active === sample) active = null;
    return sample.done ?? Promise.resolve();
  }
  function afterSubmit(encoder) {
    open(); const sample = active;
    if (!sample || sample.mapping || encoder !== sample.encoder) {
      if (sample) unknown(sample, 'Submission encoder mismatch/reuse');
      throw Error('Transmission observer submission ownership');
    }
    if (sample.entries.size !== sample.expectedViews) unknown(sample, 'Missing expected primary view');
    sample.mapping = true;
    sample.done = (async () => {
      let timer;
      const entries = [...sample.entries.values()];
      const maps = entries.map(entry => Promise.resolve().then(() => {
        if (sample.cancelled || closed) throw Error('Transmission observation retired');
        return entry.readback.mapAsync(GPUMapMode.READ);
      }));
      const all = Promise.allSettled(maps);
      try {
        const timedOut = new Promise(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); });
        let settled = await Promise.race([all, timedOut]);
        if (settled === null) {
          unknown(sample, 'Transmission observation timeout');
          for (const entry of entries) { try { entry.readback.unmap(); } catch { /* Drain all maps below. */ } }
          settled = await all;
        }
        let positive = false;
        for (let i = 0; i < settled.length; i++) {
          if (settled[i].status !== 'fulfilled') { unknown(sample, settled[i].reason?.message ?? settled[i].reason); continue; }
          if (sample.cancelled || closed) continue;
          try {
            const bytes = entries[i].readback.getMappedRange(0, entries[i].bytes);
            if (bytes.byteLength !== entries[i].bytes) throw Error('Transmission readback length');
            const words = new Uint32Array(bytes.slice(0));
            if (words[0] !== 2) unknown(sample, 'Classifier completion marker missing/invalid');
            if (words.subarray(1).some(value => value !== 0)) positive = true;
          } catch (error) { unknown(sample, error?.message ?? error); }
        }
        const details = Object.freeze({ unknown: sample.unknown, reason: sample.reasons.join('; '),
          sampleId: sample.id, expectedViews: sample.expectedViews, observedViews: entries.length,
          scope: 'Asynchronous primary-transmission preparation demand only; negative is not a render certificate' });
        if (!closed && !sample.cancelled) {
          const needed = positive || sample.unknown;
          const classification = sample.unknown ? 'unknown' : needed ? 'positive' : 'negative';
          const increment = value => Math.min(0xffffffff, value + 1);
          const last = Object.freeze({ ...details, reason: details.reason.slice(0, 2048), needed, classification });
          status = Object.freeze({ completed: increment(status.completed),
            negative: classification === 'negative' ? increment(status.negative) : status.negative,
            positive: classification === 'positive' ? increment(status.positive) : status.positive,
            unknown: classification === 'unknown' ? increment(status.unknown) : status.unknown, last });
          // Count entry to the callback even if it throws or closes the owner.
          // Its exception and non-awaited return semantics remain unchanged.
          onObservation(needed, details);
        }
      } finally {
        clearTimeout(timer);
        for (const entry of entries) { try { entry.readback.unmap(); } catch { /* Sibling cleanup must continue. */ } }
        if (active === sample) active = null;
      }
    })();
    return sample.done;
  }
  function abort(encoder) {
    if (!active) return Promise.resolve();
    if (encoder !== active.encoder) throw Error('Transmission observer abort encoder mismatch');
    return cancel(active);
  }
  function close() {
    if (closing) return closing;
    closed = true;
    const drain = active ? cancel(active) : Promise.resolve();
    closing = Promise.resolve(drain).finally(() => { for (const entry of slots.values()) destroy(entry); slots.clear(); });
    return closing;
  }
  return Object.freeze({ beginSample, encodeView, afterSubmit, abort, close,
    getStatus: () => status, get busy() { return active !== null; } });
}
