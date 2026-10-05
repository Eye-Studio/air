const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, STORAGE: 128 });

/** Immutable authored glass samples; the capillary owner poses them on the GPU. */
export async function createGlassFixedBoundaryRuntime(device, scene, quadrature, options = {}) {
  const usage = Object.freeze({ ...(options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE) });
  const count = quadrature?.sampleCount;
  if (!Number.isInteger(count) || count < 1 || count > 2048
    || !(quadrature.positions instanceof Float32Array) || quadrature.positions.length !== count * 4
    || !(quadrature.volumes instanceof Float32Array) || quadrature.volumes.length !== count
    || !quadrature.positions.every(Number.isFinite)
    || !quadrature.volumes.every(v => Number.isFinite(v) && v >= 2 ** -126))
    throw RangeError('fixed glass quadrature');
  if (!Number.isInteger(scene?.count) || scene.count < 1 || scene.count > 512)
    throw RangeError('fixed glass fluid capacity');
  const capacity = scene.count;
  const resources = new Set();
  let dead = false, disposal = null;
  const release = () => {
    const errors = [];
    for (const buffer of resources) {
      try { buffer.destroy(); resources.delete(buffer); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'fixed glass buffer retirement');
  };
  const retire = () => device.queue.onSubmittedWorkDone();
  const dispose = () => {
    dead = true;
    if (!disposal) disposal = Promise.resolve().then(retire).then(release)
      .catch(error => { disposal = null; throw error; });
    return disposal;
  };
  let scopes = 0;
  const closeScopes = async () => {
    const jobs = [];
    while (scopes) { scopes--; jobs.push(device.popErrorScope()); }
    const outcomes = await Promise.allSettled(jobs);
    const failure = outcomes.find(r => r.status === 'rejected');
    if (failure) throw failure.reason;
    const captured = outcomes.find(r => r.value);
    if (captured) throw Error(captured.value.message);
  };
  try {
    device.pushErrorScope('validation'); scopes++;
    device.pushErrorScope('out-of-memory'); scopes++;
    const allocate = (label, values) => {
      const buffer = device.createBuffer({ label, size: values.byteLength,
        usage: usage.STORAGE | usage.COPY_SRC, mappedAtCreation: true });
      resources.add(buffer);
      new Float32Array(buffer.getMappedRange()).set(values);
      buffer.unmap();
      return buffer;
    };
    const positions = allocate('fixed authored glass positions', quadrature.positions);
    const volumes = allocate('fixed authored glass volumes', quadrature.volumes);
    await closeScopes();
    const boundary = Object.freeze({ positions, volumes, count, bodyCount: count });
    return Object.freeze({
      stage(fluidPositions, countF) {
        if (dead) throw Error('fixed glass boundary disposed');
        if (!Number.isInteger(countF) || countF < 0 || countF > capacity
          || !fluidPositions || fluidPositions.size !== capacity * 16
          || !(fluidPositions.usage & usage.STORAGE)
          || fluidPositions === positions || fluidPositions === volumes)
          throw RangeError('fixed glass boundary fluid input');
        return boundary;
      },
      retire, dispose,
    });
  } catch (error) {
    try { await closeScopes(); } catch (scopeError) {
      error = new AggregateError([error, scopeError], 'fixed glass initialization', { cause: error });
    }
    try { await dispose(); } catch {
      try { Object.defineProperty(error, 'retireResources', { value: dispose, configurable: true }); }
      catch {
        error = new Error(error?.message ?? String(error), { cause: error });
        Object.defineProperty(error, 'retireResources', { value: dispose, configurable: true });
      }
    }
    throw error;
  }
}
