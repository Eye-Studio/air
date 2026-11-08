/** Numeric QA instrumentation only. It does not change pipelines, bindings,
 * dispatch sizes or queue ordering. WebGPU timestamps are nanoseconds. */
export function createOpticalPassProfiler(device) {
  const names = new WeakMap();
  const trackedDevice = new Proxy(device, { get(target, key) {
    if (key === 'createComputePipelineAsync') return async descriptor => {
      const pipeline = await target.createComputePipelineAsync(descriptor);
      names.set(pipeline, descriptor.compute.module.label || descriptor.compute.entryPoint);
      return pipeline;
    };
    const value = Reflect.get(target, key, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  function wrap(encoder, querySets, maxPasses) {
    if (!Number.isSafeInteger(maxPasses) || maxPasses < 1 || maxPasses > 4096) throw RangeError('Bounded optical profiling pass capacity');
    if (!Array.isArray(querySets) || querySets.length !== Math.ceil(maxPasses / 2048)
      || querySets.some((q, i) => q?.count !== Math.min(2048, maxPasses - i * 2048) * 2))
      throw RangeError('Optical profiling requires query sets of at most 4096 queries');
    const passes = [];
    const trackedEncoder = new Proxy(encoder, { get(target, key) {
      if (key === 'beginComputePass') return (descriptor = {}) => {
        if (passes.length >= maxPasses || descriptor.timestampWrites) throw RangeError('Optical profiling query capacity/ownership');
        const index = passes.length, record = { name: null, dispatches: 0 };
        const pass = target.beginComputePass({ ...descriptor, timestampWrites: {
          querySet: querySets[Math.floor(index / 2048)], beginningOfPassWriteIndex: (index % 2048) * 2, endOfPassWriteIndex: (index % 2048) * 2 + 1 } });
        passes.push(record);
        return new Proxy(pass, { get(p, operation) {
          if (operation === 'setPipeline') return pipeline => {
            const name = names.get(pipeline) ?? null;
            record.name = record.name && record.name !== name ? 'mixed-pipelines' : name;
            return p.setPipeline(pipeline);
          };
          if (operation === 'dispatchWorkgroups') return (...args) => { record.dispatches++; return p.dispatchWorkgroups(...args); };
          const value = Reflect.get(p, operation, p);
          return typeof value === 'function' ? value.bind(p) : value;
        } });
      };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    } });
    return { encoder: trackedEncoder, passes };
  }
  return { device: trackedDevice, wrap };
}

/** Empty marker passes bracket the complete graph. CPU encode is not wrapped,
 * and both policies pay the same two marker passes. No per-stage attribution. */
export function summarizeOpticalWholeTimestamps(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== 32) throw TypeError('Four whole-graph timestamps required');
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), times = Array.from({ length: 4 }, (_, i) => data.getBigUint64(i * 8, true));
  for (let i = 1; i < 4; i++) if (times[i] < times[i - 1]) throw RangeError('Nonmonotonic whole-graph GPU timestamps');
  return { wholeGpuMs: Number(times[2] - times[1]) / 1e6, passGpuMs: null, betweenPassMs: null, groups: {} };
}

export function summarizeOpticalPassTimestamps(bytes, passes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== passes.length * 16 || !passes.length)
    throw TypeError('Exact optical timestamp payload required');
  const words = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), groups = {};
  let first, last = 0n, sum = 0n, previous = 0n, dispatches = 0;
  for (let i = 0; i < passes.length; i++) {
    const { name, dispatches: count } = passes[i];
    if (typeof name !== 'string' || !name || !Number.isSafeInteger(count) || count < 1) throw TypeError('Labeled dispatched optical passes required');
    const begin = words.getBigUint64(i * 16, true), end = words.getBigUint64(i * 16 + 8, true);
    if (end < begin || i && begin < previous) throw RangeError('Nonmonotonic optical GPU timestamps');
    first ??= begin; previous = end; last = end; sum += end - begin; dispatches += count;
    const group = groups[name] ??= { nanoseconds: 0n, passes: 0, dispatches: 0 };
    group.nanoseconds += end - begin; group.passes++; group.dispatches += count;
  }
  const region = last - first;
  return { wholeGpuMs: Number(region) / 1e6, passGpuMs: Number(sum) / 1e6, betweenPassMs: Number(region - sum) / 1e6,
    passes: passes.length, dispatches, groups: Object.fromEntries(Object.entries(groups).map(([name, g]) =>
      [name, { gpuMs: Number(g.nanoseconds) / 1e6, passes: g.passes, dispatches: g.dispatches }])) };
}
