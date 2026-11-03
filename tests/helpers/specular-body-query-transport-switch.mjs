// QA-only host pairing. Source/pipeline selection and fallback belong to the caller.
export function createSpecularBodyQueryTransportSwitch(api, stages) {
  if (typeof api?.createWebGPUTransport !== 'function') throw TypeError('Transport API required');
  if (!Array.isArray(stages) || stages.length !== 6) throw TypeError('Six candidate stages required');
  const factory = api.createWebGPUTransport;
  const pairs = new Set();
  let mode = 'full', disposed = false;
  let original = 0, candidate = 0, created = 0, live = 0;
  function alive() {
    if (disposed) throw Error('Transport switch disposed');
  }
  function replace(object, overrides) {
    const descriptors = Object.getOwnPropertyDescriptors(object);
    for (const [key, value] of Object.entries(overrides)) {
      descriptors[key] = { ...descriptors[key], value };
      delete descriptors[key].get;
      delete descriptors[key].set;
    }
    return Object.create(Object.getPrototypeOf(object), descriptors);
  }
  function createWebGPUTransport(...args) {
    alive();
    const descriptor = args[0];
    if (descriptor?.label !== 'specular') return Reflect.apply(factory, api, args);
    if (descriptor.recordStride !== 384 || !Array.isArray(descriptor.stages) || descriptor.stages.length !== 5) {
      throw TypeError('Expected compact five-stage Specular transport');
    }
    const full = Reflect.apply(factory, api, args);
    created++; live++;
    let split, closed = false;
    const pair = {
      isReady() { return !closed && !!split; },
      prepare() {
        if (closed) throw Error('Transport owner disposed');
        if (!split) {
          try {
            split = Reflect.apply(factory, api, [replace(descriptor, { stages }), ...args.slice(1)]);
            created++; live++;
          } catch (error) {
            // Published baseline owners must survive failure of an optional trial.
            mode = 'full';
            throw error;
          }
        }
      },
      dispose() {
        if (closed) return;
        closed = true;
        pairs.delete(pair);
        let failure;
        for (const owner of [full, split]) {
          if (!owner) continue;
          live--;
          try { owner.dispose(); } catch (error) { failure ??= error; }
        }
        if (failure) throw failure;
      },
    };
    pairs.add(pair);
    try {
      if (mode === 'candidate') pair.prepare();
      return replace(full, {
        beginFrame(...values) {
          alive();
          if (closed) throw Error('Transport owner disposed');
          let result, failure;
          for (const owner of [full, split]) {
            if (!owner) continue;
            try { const value = Reflect.apply(owner.beginFrame, owner, values); if (owner === full) result = value; }
            catch (error) { failure ??= error; }
          }
          if (failure) throw failure;
          return result;
        },
        encode(...values) {
          alive();
          if (closed) throw Error('Transport owner disposed');
          if (mode === 'candidate') pair.prepare();
          const selected = mode === 'candidate' ? split : full;
          const result = Reflect.apply(selected.encode, selected, values);
          if (selected === full) original++; else candidate++;
          return result;
        },
        dispose: pair.dispose,
      });
    } catch (error) {
      try { pair.dispose(); } catch { /* Preserve the construction failure. */ }
      throw error;
    }
  }
  return {
    api: replace(api, { createWebGPUTransport }),
    setMode(value) {
      if (typeof value !== 'string' || (value !== 'full' && value !== 'candidate')) throw TypeError('Unknown transport mode');
      alive();
      mode = value;
      return true;
    },
    prepare() { alive(); for (const pair of pairs) pair.prepare(); },
    getStatus() { return { mode, disposed, original, candidate, created, live,
      readyCandidate: !disposed && pairs.size > 0 && [...pairs].every(pair => pair.isReady()) }; },
    dispose() {
      if (disposed) return;
      disposed = true;
      let failure;
      for (const pair of [...pairs]) {
        try { pair.dispose(); } catch (error) { failure ??= error; }
      }
      if (failure) throw failure;
    },
  };
}
