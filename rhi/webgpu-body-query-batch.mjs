import { bodyQueryDispatch } from '../shaders/webgpu/body-query-stage.mjs';

function validateIdentity(identity) {
  if (!identity || !identity.snapshotKey || typeof identity.snapshotKey !== 'object'
      || !identity.viewKey || typeof identity.viewKey !== 'object'
      || !Number.isSafeInteger(identity.frameIndex) || identity.frameIndex < 0) {
    throw TypeError('Body query identity requires opaque snapshot/view objects and a nonnegative safe frameIndex');
  }
}

/** Prototype-only group 3 owner. Scene resources and submission remain caller-owned. */
export function createBodyQueryBatch({ device, identity, queryBytes,
  budgetBytes = 32 * 1024 * 1024, usage = globalThis.GPUBufferUsage } = {}) {
  validateIdentity(identity);
  const { snapshotKey, viewKey, frameIndex } = identity;
  if (!device || typeof device.createBuffer !== 'function'
      || typeof device.createBindGroup !== 'function' || typeof device.queue?.writeBuffer !== 'function') {
    throw TypeError('Body query GPU device required');
  }
  if (!(queryBytes instanceof Uint8Array) || !queryBytes.byteLength || queryBytes.byteLength % 32) {
    throw RangeError('Nonempty Uint8Array of 32-byte body queries required; empty callers must skip');
  }
  if (!Number.isSafeInteger(budgetBytes) || budgetBytes <= 0) throw RangeError('Invalid body query budget');
  for (const name of ['maxStorageBufferBindingSize', 'maxBufferSize', 'maxComputeWorkgroupsPerDimension']) {
    if (!Number.isSafeInteger(device.limits?.[name]) || device.limits[name] <= 0) {
      throw RangeError(`Invalid device limit: ${name}`);
    }
  }
  for (const name of ['STORAGE', 'COPY_DST', 'COPY_SRC']) {
    if (!Number.isInteger(usage?.[name]) || usage[name] <= 0 || usage[name] > 0x7fffffff) {
      throw TypeError(`GPUBufferUsage.${name} required`);
    }
  }
  const count = queryBytes.byteLength / 32;
  const dispatch = Object.freeze(bodyQueryDispatch(count, device.limits.maxComputeWorkgroupsPerDimension));
  const byteSizes = Object.freeze({ requests: dispatch.queryBytes, results: dispatch.resultBytes,
    total: dispatch.queryBytes + dispatch.resultBytes });
  if (byteSizes.total > budgetBytes
      || Math.max(byteSizes.requests, byteSizes.results) > device.limits.maxStorageBufferBindingSize
      || Math.max(byteSizes.requests, byteSizes.results) > device.limits.maxBufferSize) {
    throw RangeError('Body query batch exceeds budget or device buffer limits');
  }

  // Copy raw bytes, including padding, signed zero and NaN payloads; never repack f32s.
  const upload = new Uint8Array(queryBytes);
  const poison = new Uint32Array(count).fill(0x7fc0a111);
  let requests, results;
  function destroy() {
    try { requests?.destroy(); } finally { results?.destroy(); }
  }
  try {
    requests = device.createBuffer({ label: 'body-query-requests', size: byteSizes.requests,
      usage: usage.STORAGE | usage.COPY_DST });
    results = device.createBuffer({ label: 'body-query-results', size: byteSizes.results,
      usage: usage.STORAGE | usage.COPY_SRC | usage.COPY_DST });
    device.queue.writeBuffer(requests, 0, upload);
    device.queue.writeBuffer(results, 0, poison);
  } catch (error) {
    destroy();
    throw error;
  }

  let encoded = false, disposed = false, disposal;
  function assertCurrent(current = {}) {
    if (disposed) throw Error('Body query batch is disposed');
    validateIdentity(current.identity);
    if (current.device !== device || current.identity.snapshotKey !== snapshotKey
        || current.identity.viewKey !== viewKey || current.identity.frameIndex !== frameIndex) {
      throw Error('Body query device/snapshot/view/frame identity mismatch');
    }
  }
  return Object.freeze({
    requests, results, count, dispatch, byteSizes, assertCurrent,
    encode(encoder, { pipeline, sceneBindGroups, device: currentDevice, identity: currentIdentity } = {}) {
      assertCurrent({ device: currentDevice, identity: currentIdentity });
      if (encoded) throw Error('Body query batch is already encoded');
      if (typeof encoder?.beginComputePass !== 'function' || typeof pipeline?.getBindGroupLayout !== 'function'
          || !Array.isArray(sceneBindGroups) || sceneBindGroups.length !== 3
          || Array.from(sceneBindGroups).some(group => !group)) {
        throw TypeError('Body query encoder, pipeline and three scene bind groups required');
      }
      const group = device.createBindGroup({ label: 'body-query-group3', layout: pipeline.getBindGroupLayout(3),
        entries: [
          { binding: 0, resource: { buffer: requests, offset: 0, size: byteSizes.requests } },
          { binding: 1, resource: { buffer: results, offset: 0, size: byteSizes.results } },
        ] });
      // Once recording starts, even a partial encode requires caller completion before retirement.
      encoded = true;
      const pass = encoder.beginComputePass({ label: 'body-query-batch' });
      try {
        pass.setPipeline(pipeline);
        for (let i = 0; i < 3; i++) pass.setBindGroup(i, sceneBindGroups[i]);
        pass.setBindGroup(3, group);
        pass.dispatchWorkgroups(dispatch.x, dispatch.y, dispatch.z);
      } finally {
        pass.end();
      }
    },
    dispose(completion) {
      if (disposed) return disposal;
      if ((encoded || completion !== undefined) && typeof completion?.then !== 'function') {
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
}
