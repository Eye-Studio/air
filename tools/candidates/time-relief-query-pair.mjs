// Isolated instrumented root-query timing, not whole-frame or FPS evidence.
export async function timeReliefQueryPair({ device, pipelines, bindGroups, groupSets, workgroups, signal, onProgress } = {}) {
  if (!device?.features?.has('timestamp-query')) throw Error('timestamp-query feature required; no wall-clock substitute');
  const bindings = groupSets === undefined && Array.isArray(bindGroups) ? bindGroups.map(group => [group]) : groupSets;
  if (!Array.isArray(pipelines) || pipelines.length !== 2 || Array.from(pipelines).some(value => !value)
    || groupSets !== undefined && bindGroups !== undefined
    || !Array.isArray(bindings) || bindings.length !== 2 || Array.from(bindings).some(groups =>
      !Array.isArray(groups) || groups.length < 1 || groups.length > (device.limits?.maxBindGroups ?? 4)
      || Array.from(groups).some(group => !group))
    || (onProgress !== undefined && typeof onProgress !== 'function')
    || (signal !== undefined && (typeof signal.addEventListener !== 'function'
      || typeof signal.removeEventListener !== 'function'))) throw TypeError('Invalid query pair inputs');
  const max = device.limits?.maxComputeWorkgroupsPerDimension ?? 65535;
  if (!Array.isArray(workgroups) || workgroups.length !== 2
    || Array.from(workgroups).some(value => !Number.isSafeInteger(value) || value < 1 || value > max)) {
    throw RangeError('Invalid workgroups');
  }
  const ownedBindings = bindings.map(groups => groups.slice());
  const groupsPerArm = workgroups.slice();
  const abortError = () => signal?.reason ?? Object.assign(Error('Timing aborted'), { name: 'AbortError' });
  let lost, rejectPending, finished = false;
  device.lost.then(info => {
    if (finished) return;
    lost = Error(`Timing device lost: ${info.message || info.reason || 'unknown'}`);
    rejectPending?.(lost);
  });
  const check = () => { if (signal?.aborted) throw abortError(); if (lost) throw lost; };
  const resources = [];
  let failure;
  try {
    check();
    const queries = device.createQuerySet({ type: 'timestamp', count: 4 }); resources.push(queries);
    const resolve = device.createBuffer({ size: 32, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    resources.push(resolve);
    const readback = device.createBuffer({ size: 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    resources.push(readback);
    const rawMs = [[], []], order = [];
    for (let trial = 0; trial < 20; trial++) {
      check();
      const arms = trial % 2 === 0 ? [0, 1] : [1, 0];
      const encoder = device.createCommandEncoder();
      for (const arm of arms) {
        const pass = encoder.beginComputePass({ timestampWrites: { querySet: queries,
          beginningOfPassWriteIndex: arm * 2, endOfPassWriteIndex: arm * 2 + 1 } });
        pass.setPipeline(pipelines[arm]);
        ownedBindings[arm].forEach((group, index) => pass.setBindGroup(index, group));
        for (let batch = 0; batch < 8; batch++) pass.dispatchWorkgroups(groupsPerArm[arm]);
        pass.end();
      }
      encoder.resolveQuerySet(queries, 0, 4, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, readback, 0, 32);
      device.queue.submit([encoder.finish()]);
      let timer, mapped = false, words;
      const aborted = () => rejectPending?.(abortError());
      try {
        const interrupted = new Promise((_, reject) => {
          rejectPending = reject;
          timer = setTimeout(() => reject(Error('Timestamp readback timeout (15s)')), 15000);
          signal?.addEventListener('abort', aborted, { once: true });
        });
        check();
        await Promise.race([readback.mapAsync(GPUMapMode.READ), interrupted]);
        mapped = true;
        check();
        const range = readback.getMappedRange();
        if (range.byteLength !== 32) throw Error('Invalid timestamp readback length');
        words = new BigUint64Array(range).slice();
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', aborted);
        rejectPending = undefined;
        if (mapped) readback.unmap();
      }
      if (words[1] <= words[0] || words[3] <= words[2]
        || words[arms[0] * 2 + 1] > words[arms[1] * 2]) throw Error('Invalid ordered timestamps');
      const milliseconds = [Number(words[1] - words[0]) / 1e6, Number(words[3] - words[2]) / 1e6];
      if (milliseconds.some(value => !Number.isFinite(value) || value <= 0)) throw Error('Invalid timestamp duration');
      if (trial >= 4) {
        rawMs[0].push(milliseconds[0]); rawMs[1].push(milliseconds[1]); order.push(arms.slice());
      }
      await onProgress?.({ phase: trial < 4 ? 'warmup' : 'measured',
        completed: trial < 4 ? trial + 1 : trial - 3, total: trial < 4 ? 4 : 16, order: arms.slice() });
    }
    check();
    if (rawMs.some(values => values.length !== 16)) throw Error('Incomplete timestamp samples');
    const medianPerDispatchMs = rawMs.map(values => {
      const sorted = values.slice().sort((a, b) => a - b);
      return (sorted[7] + sorted[8]) / 2 / 8;
    });
    return { scope: 'Isolated instrumented root-query GPU timestamps; not frame time or FPS',
      batch: 8, samples: 16, warmup: 4, rawMs, rawMsUnit: 'milliseconds per eight-dispatch batch', medianPerDispatchMs, order };
  } catch (error) { failure = error; throw error; }
  finally {
    finished = true; rejectPending = undefined;
    let cleanupError;
    for (const resource of resources.reverse()) {
      try { resource.destroy(); } catch (error) { cleanupError ??= error; }
    }
    if (!failure && cleanupError) throw cleanupError;
  }
}
