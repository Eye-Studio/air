const USAGE = { COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };

/** Counts are GPU content, not host-certified values. Consumer shaders still validate. */
export function validateBoundaryCountSnapshot(snapshot, usage, peers = []) {
  const b = snapshot?.buffer;
  if (!b || b.size !== 16 || !(b.usage & usage.STORAGE) || !(b.usage & usage.COPY_SRC)
    || peers.includes(b)) throw RangeError('boundary count snapshot buffer/alias');
  return b;
}

export function packBoundaryCountParameters({ countF, staticB = 0, producerCapacity, boundaryCapacity }) {
  if (![countF, staticB, producerCapacity, boundaryCapacity].every(n => Number.isInteger(n) && n >= 0 && n <= 65536)
    || staticB > boundaryCapacity || producerCapacity > boundaryCapacity - staticB
    || countF > 65536 - boundaryCapacity) throw RangeError('boundary GPU count capacity');
  return new Uint32Array([countF, staticB, producerCapacity, boundaryCapacity]);
}

/** No submit/readback: caller fences and retires immutable returned resources. */
export async function createLiquidBoundaryCountGpu(device, source, options = {}) {
  if (typeof source !== 'string' || !source.trim()) throw TypeError('boundary count WGSL');
  const usage = Object.freeze({ ...(options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE) });
  const compute = options.shaderStageCompute ?? globalThis.GPUShaderStage?.COMPUTE ?? 4;
  device.pushErrorScope('validation');
  let scopeOpen = true;
  try {
    const layout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: compute, buffer: { type: 'uniform', minBindingSize: 16 } },
      { binding: 1, visibility: compute, buffer: { type: 'read-only-storage', minBindingSize: 16 } },
      { binding: 2, visibility: compute, buffer: { type: 'storage', minBindingSize: 16 } },
    ] });
    const module = device.createShaderModule({ code: source });
    const job = device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      compute: { module, entryPoint: 'resolveBoundaryCount' } });
    job.catch(() => {});
    const scope = device.popErrorScope(); scopeOpen = false;
    const results = await Promise.allSettled([job, scope]);
    const failure = results.find(r => r.status === 'rejected');
    if (failure) throw failure.reason;
    if (results[1].value) throw Error(results[1].value.message);
    const pipeline = results[0].value;
    let dead = false;
    return Object.freeze({
      encode(encoder, producerStatus, parameters) {
        if (dead) throw Error('boundary count GPU destroyed');
        const words = packBoundaryCountParameters(parameters);
        if (!encoder || typeof encoder.beginComputePass !== 'function') throw TypeError('boundary count encoder');
        if (!producerStatus || producerStatus.size !== 16 || !(producerStatus.usage & usage.STORAGE))
          throw RangeError('boundary producer status');
        let uniform, buffer;
        try {
          uniform = device.createBuffer({ size: 16, usage: usage.UNIFORM, mappedAtCreation: true });
          new Uint32Array(uniform.getMappedRange()).set(words); uniform.unmap();
          buffer = device.createBuffer({ size: 16, usage: usage.STORAGE | usage.COPY_SRC });
          const group = device.createBindGroup({ layout, entries: [uniform, producerStatus, buffer].map((b, binding) => ({
            binding, resource: { buffer: b },
          })) });
          const pass = encoder.beginComputePass({ label: 'immutable boundary counts' });
          pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(1); pass.end();
          return Object.freeze({ buffer, countF: words[0], staticB: words[1], boundaryCapacity: words[3],
            resources: Object.freeze([uniform, buffer]) });
        } catch (error) {
          const errors = [error];
          for (const b of [buffer, uniform]) { try { b?.destroy(); } catch (e) { errors.push(e); } }
          if (errors.length > 1) throw new AggregateError(errors, 'boundary count encode cleanup', { cause: error });
          throw error;
        }
      },
      destroy() { dead = true; },
    });
  } catch (error) {
    if (scopeOpen) { try { await device.popErrorScope(); } catch { /* preserve compilation error */ } }
    throw error;
  }
}
