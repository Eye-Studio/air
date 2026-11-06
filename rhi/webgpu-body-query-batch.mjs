import { bodyQueryDispatch } from '../shaders/webgpu/body-query-stage.mjs';

function validateIdentity(identity) {
  if (!identity || !identity.snapshotKey || typeof identity.snapshotKey !== 'object'
      || !identity.viewKey || typeof identity.viewKey !== 'object'
      || !Number.isSafeInteger(identity.frameIndex) || identity.frameIndex < 0) {
    throw TypeError('Body query identity requires opaque snapshot/view objects and a nonnegative safe frameIndex');
  }
}

/** Prototype-only group 3 owner. Scene resources and submission remain caller-owned. */
export function createBodyQueryBatch({ device, identity, queryBytes, queryCount, generationTag, viewport,
  compaction, budgetBytes = 32 * 1024 * 1024, usage = globalThis.GPUBufferUsage } = {}) {
  validateIdentity(identity);
  const { snapshotKey, viewKey, frameIndex } = identity;
  if (!device || typeof device.createBuffer !== 'function'
      || typeof device.createBindGroup !== 'function' || typeof device.queue?.writeBuffer !== 'function') {
    throw TypeError('Body query GPU device required');
  }
  const gpuProduced = queryCount !== undefined;
  const compact = compaction !== undefined;
  const compactRecords = compaction?.records, compactInitialCount = compaction?.initialCount;
  if (gpuProduced ? (queryBytes !== undefined || !Number.isSafeInteger(queryCount) || queryCount <= 0)
    : (!(queryBytes instanceof Uint8Array) || !queryBytes.byteLength || queryBytes.byteLength % 32)) {
    throw RangeError('Nonempty Uint8Array of 32-byte body queries required; empty callers must skip');
  }
  if (gpuProduced && (!Number.isInteger(generationTag) || generationTag <= 0 || generationTag > 0xffffffff
    || !Array.isArray(viewport) || viewport.length !== 2
    || Array.from(viewport).some(v => !Number.isInteger(v) || v <= 0 || v > 0xffffffff))) {
    throw RangeError('GPU query production requires a nonzero u32 tag and positive u32 viewport');
  }
  if (!gpuProduced && (generationTag !== undefined || viewport !== undefined)) throw TypeError('CPU query mode has no readiness admission');
  if (compact && (!gpuProduced || !compaction || !Number.isSafeInteger(compactRecords)
      || compactRecords <= 0 || compactRecords > queryCount
      || (compactInitialCount !== 0 && compactInitialCount !== 1))) {
    throw RangeError('GPU compaction requires bounded positive records and initialCount 0 or 1');
  }
  if (!Number.isSafeInteger(budgetBytes) || budgetBytes <= 0) throw RangeError('Invalid body query budget');
  for (const name of ['maxStorageBufferBindingSize', 'maxBufferSize', 'maxComputeWorkgroupsPerDimension']) {
    if (!Number.isSafeInteger(device.limits?.[name]) || device.limits[name] <= 0) {
      throw RangeError(`Invalid device limit: ${name}`);
    }
  }
  for (const name of ['STORAGE', 'COPY_DST', 'COPY_SRC', ...(gpuProduced ? ['UNIFORM'] : []), ...(compact ? ['INDIRECT'] : [])]) {
    if (!Number.isInteger(usage?.[name]) || usage[name] <= 0 || usage[name] > 0x7fffffff) {
      throw TypeError(`GPUBufferUsage.${name} required`);
    }
  }
  const count = gpuProduced ? queryCount : queryBytes.byteLength / 32;
  const dispatch = Object.freeze(bodyQueryDispatch(count, device.limits.maxComputeWorkgroupsPerDimension));
  const byteSizes = Object.freeze({ requests: dispatch.queryBytes, results: dispatch.resultBytes,
    ...(gpuProduced ? { ready: count * 4, admission: 16 } : {}),
    ...(compact ? { counter: 16, map: compactRecords * 4, indirect: 16 } : {}),
    total: dispatch.queryBytes + dispatch.resultBytes + (gpuProduced ? count * 4 + 16 : 0)
      + (compact ? compactRecords * 4 + 32 : 0) });
  const largestBuffer = Math.max(...Object.entries(byteSizes).filter(([name]) => name !== 'total').map(([, size]) => size));
  if (!Number.isSafeInteger(byteSizes.total) || byteSizes.total > budgetBytes
      || largestBuffer > device.limits.maxStorageBufferBindingSize
      || largestBuffer > device.limits.maxBufferSize) {
    throw RangeError('Body query batch exceeds budget or device buffer limits');
  }

  // Copy raw bytes, including padding, signed zero and NaN payloads; never repack f32s.
  const upload = gpuProduced ? null : new Uint8Array(queryBytes);
  const poison = new Uint32Array(count).fill(0x7fc0a111);
  let requests, results, ready, admission, counter, map, indirect;
  function destroy() {
    const buffers = [requests, results, ready, admission, counter, map, indirect];
    function destroyAt(index) {
      if (index === buffers.length) return;
      try { buffers[index]?.destroy(); } finally { destroyAt(index + 1); }
    }
    destroyAt(0);
  }
  try {
    requests = device.createBuffer({ label: 'body-query-requests', size: byteSizes.requests,
      usage: usage.STORAGE | usage.COPY_DST | (gpuProduced ? usage.COPY_SRC : 0) });
    results = device.createBuffer({ label: 'body-query-results', size: byteSizes.results,
      usage: usage.STORAGE | usage.COPY_SRC | usage.COPY_DST });
    if (gpuProduced) {
      // Fresh WebGPU buffers are zero-initialized: no stale positive readiness tag.
      ready = device.createBuffer({ label: 'body-query-ready', size: byteSizes.ready,
        usage: usage.STORAGE | usage.COPY_SRC });
      admission = device.createBuffer({ label: 'body-query-admission', size: 16,
        usage: usage.UNIFORM | usage.COPY_DST });
      const bytes = new ArrayBuffer(16), view = new DataView(bytes);
      [count, generationTag, ...viewport].forEach((value, i) => view.setUint32(i * 4, value, true));
      device.queue.writeBuffer(admission, 0, new Uint8Array(bytes));
    } else device.queue.writeBuffer(requests, 0, upload);
    if (compact) {
      // Counter ABI: atomic count at byte 0, atomic overflow at byte 4.
      counter = device.createBuffer({ label: 'body-query-counter', size: byteSizes.counter,
        usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC });
      // Fresh zero map entries are invalid; producers store query index + 1.
      map = device.createBuffer({ label: 'body-query-map', size: byteSizes.map,
        usage: usage.STORAGE | usage.COPY_SRC });
      indirect = device.createBuffer({ label: 'body-query-indirect', size: byteSizes.indirect,
        usage: usage.STORAGE | usage.INDIRECT | usage.COPY_SRC });
      device.queue.writeBuffer(counter, 0, new Uint32Array([compactInitialCount, 0, 0, 0]));
    }
    device.queue.writeBuffer(results, 0, poison);
  } catch (error) {
    destroy();
    throw error;
  }

  let encoded = false, rootComplete = false, rootEncoder, recorded = false, producerStarted = false, produced = false, producerEncoder, disposed = false, disposal;
  let finalizeStarted = false, finalized = false;
  function assertCurrent(current = {}) {
    if (disposed) throw Error('Body query batch is disposed');
    validateIdentity(current.identity);
    if (current.device !== device || current.identity.snapshotKey !== snapshotKey
        || current.identity.viewKey !== viewKey || current.identity.frameIndex !== frameIndex) {
      throw Error('Body query device/snapshot/view/frame identity mismatch');
    }
  }
  return Object.freeze({
    requests, results, ready, admission, counter, map, indirect, gpuProduced, count, dispatch, byteSizes, assertCurrent,
    assertEncoded(current, encoder) {
      assertCurrent(current);
      if (!rootComplete || encoder !== rootEncoder) throw Error('Dependency requires a completed root encode on the same ordered encoder');
    },
    encodeProducer(encoder, { pipeline, sceneBindGroups, dynamicOffsets = [[], [], []],
      producerCount, dependencies = [], device: currentDevice, identity: currentIdentity } = {}) {
      assertCurrent({ device: currentDevice, identity: currentIdentity });
      if (!gpuProduced || producerStarted || encoded) throw Error('GPU query producer is unavailable or already recorded');
      if (!Number.isSafeInteger(producerCount) || producerCount <= 0 || producerCount > (compact ? compactRecords : count)) throw RangeError('Bounded producer count required');
      const work = bodyQueryDispatch(producerCount, device.limits.maxComputeWorkgroupsPerDimension);
      validateEncode(encoder, pipeline, sceneBindGroups, dynamicOffsets);
      if (!Array.isArray(dependencies) || Array.from(dependencies).some(b => !b?.gpuProduced || typeof b.assertEncoded !== 'function')) {
        throw TypeError('GPU query dependencies require encoded GPU batches');
      }
      for (const dependency of dependencies) dependency.assertEncoded({ device, identity: currentIdentity }, encoder);
      const group = queryGroup(pipeline, true);
      producerStarted = true;
      recorded = true;
      recordPass(encoder, pipeline, sceneBindGroups, dynamicOffsets, group, work);
      producerEncoder = encoder;
      produced = true;
    },
    encodeFinalize(encoder, { pipeline, sceneBindGroups, dynamicOffsets = [[], [], []],
      device: currentDevice, identity: currentIdentity } = {}) {
      assertCurrent({ device: currentDevice, identity: currentIdentity });
      if (!compact || finalizeStarted || encoded) throw Error('Compact finalize is unavailable or already recorded');
      if (!produced) throw Error('Compact finalize requires its GPU producer first');
      if (encoder !== producerEncoder) throw Error('GPU query producer and finalize require the same ordered encoder');
      validateEncode(encoder, pipeline, sceneBindGroups, dynamicOffsets);
      const group = device.createBindGroup({ label: 'body-query-finalize-group3', layout: pipeline.getBindGroupLayout(3), entries: [
        queryEntry(3, admission, byteSizes.admission), queryEntry(4, counter, byteSizes.counter),
        queryEntry(6, indirect, byteSizes.indirect),
      ] });
      finalizeStarted = true;
      recorded = true;
      recordPass(encoder, pipeline, sceneBindGroups, dynamicOffsets, group, { x: 1, y: 1, z: 1 });
      finalized = true;
    },
    encode(encoder, { pipeline, sceneBindGroups, dynamicOffsets = [[], [], []], device: currentDevice, identity: currentIdentity } = {}) {
      assertCurrent({ device: currentDevice, identity: currentIdentity });
      if (encoded) throw Error('Body query batch is already encoded');
      if (gpuProduced && !produced) throw Error('Body query requires its GPU producer first');
      if (gpuProduced && encoder !== producerEncoder) throw Error('GPU query producer and root require the same ordered encoder');
      if (compact && !finalized) throw Error('Compact root requires a successful finalize first');
      validateEncode(encoder, pipeline, sceneBindGroups, dynamicOffsets);
      const group = queryGroup(pipeline, false);
      // Once recording starts, even a partial encode requires caller completion before retirement.
      encoded = true;
      recorded = true;
      recordPass(encoder, pipeline, sceneBindGroups, dynamicOffsets, group, dispatch, compact);
      rootComplete = true;
      rootEncoder = encoder;
    },
    dispose(completion) {
      if (disposed) return disposal;
      if ((recorded || completion !== undefined) && typeof completion?.then !== 'function') {
        throw TypeError('Encoded body query disposal requires a thenable completion fence');
      }
      disposed = true;
      if (completion !== undefined) {
        disposal = Promise.resolve(completion).finally(destroy);
      } else {
        destroy();
        disposal = Promise.resolve();
      }
      return disposal;
    },
  });

  function validateEncode(encoder, pipeline, sceneBindGroups, offsets) {
    if (typeof encoder?.beginComputePass !== 'function' || typeof pipeline?.getBindGroupLayout !== 'function'
      || !Array.isArray(sceneBindGroups) || sceneBindGroups.length !== 3 || Array.from(sceneBindGroups).some(g => !g)
      || !Array.isArray(offsets) || offsets.length !== 3 || Array.from(offsets).some(a => !Array.isArray(a)
        || Array.from(a).some(n => !Number.isInteger(n) || n < 0 || n > 0xffffffff))) {
      throw TypeError('Body query encoder, pipeline, three scene bind groups and u32 dynamic offsets required');
    }
  }
  function queryGroup(pipeline, producer) {
    const entry = queryEntry;
    return device.createBindGroup({ label: 'body-query-group3', layout: pipeline.getBindGroupLayout(3), entries: [
      entry(0, requests, byteSizes.requests), ...(!producer ? [entry(1, results, byteSizes.results)] : []),
      ...(gpuProduced ? [entry(2, ready, byteSizes.ready), entry(3, admission, byteSizes.admission)] : []),
      ...(producer && compact ? [entry(4, counter, byteSizes.counter), entry(5, map, byteSizes.map)] : []),
    ] });
  }
  function queryEntry(binding, buffer, size) { return { binding, resource: { buffer, offset: 0, size } }; }
  function recordPass(encoder, pipeline, sceneBindGroups, offsets, group, work, useIndirect = false) {
    const pass = encoder.beginComputePass({ label: 'body-query-batch' });
    try {
      pass.setPipeline(pipeline);
      for (let i = 0; i < 3; i++) {
        if (offsets[i].length) pass.setBindGroup(i, sceneBindGroups[i], offsets[i]);
        else pass.setBindGroup(i, sceneBindGroups[i]);
      }
      pass.setBindGroup(3, group);
      if (useIndirect) pass.dispatchWorkgroupsIndirect(indirect, 0);
      else pass.dispatchWorkgroups(work.x, work.y, work.z);
    } finally { pass.end(); }
  }
}
