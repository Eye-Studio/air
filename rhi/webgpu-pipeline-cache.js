/** Immutable pipeline objects only. Scene buffers, bind groups and encoders are never cached. */
(function () {
  function canonical(value) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
    if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object') {
      const proto = Object.getPrototypeOf(value);
      if (proto !== null && Object.getPrototypeOf(proto) !== null) throw TypeError('Plain pipeline descriptors required');
      return '{' + Object.keys(value).sort().filter(key => value[key] !== undefined)
        .map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
    }
    throw TypeError('Finite, serializable pipeline descriptors required');
  }

  function create({ capacity = 64, now = () => performance.now() } = {}) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw TypeError('Positive pipeline cache capacity required');
    if (typeof now !== 'function') throw TypeError('Compilation clock must be a function');
    const devices = new WeakMap();
    function record(device) {
      if (!device || typeof device.createComputePipelineAsync !== 'function') throw TypeError('WebGPU device required');
      let state = devices.get(device);
      if (!state) {
        state = { entries: new Map(), layouts: new Map(), retired: false, hits: 0, misses: 0 };
        devices.set(device, state);
        device.lost?.then(() => { state.retired = true; state.entries.clear(); state.layouts.clear(); });
      }
      if (state.retired) throw Error('Pipeline cache device is retired');
      return state;
    }
    function layout(state, device, descriptor) {
      const key = canonical(descriptor);
      if (!state.layouts.has(key)) {
        // Copy descriptors so caller mutation cannot alter an admitted layout's contract.
        state.layouts.set(key, device.createBindGroupLayout(JSON.parse(key)));
      }
      return state.layouts.get(key);
    }
    function pruneLayouts(state) {
      const used = new Set([...state.entries.values()].flatMap(entry => entry.layoutKeys));
      for (const key of state.layouts.keys()) if (!used.has(key)) state.layouts.delete(key);
    }
    function getCompute(device, { code, entryPoint, bindGroups, constants = {}, assertOpen, onCompilePhase } = {}) {
      const state = record(device);
      if (typeof code !== 'string' || !code || typeof entryPoint !== 'string' || !entryPoint
        || !Array.isArray(bindGroups) || bindGroups.length > (device.limits?.maxBindGroups ?? 4)) {
        throw TypeError('Source, entry point and bounded explicit group descriptors required');
      }
      if (onCompilePhase !== undefined && typeof onCompilePhase !== 'function') throw TypeError('Compilation phase observer must be a function');
      const descriptorKey = canonical({ entryPoint, bindGroups, constants });
      // Use exact source, not a collision-prone short hash. Device identity separates features/backends.
      const key = JSON.stringify([code, descriptorKey]);
      const previous = state.entries.get(key);
      if (previous) {
        state.hits++;
        state.entries.delete(key); state.entries.set(key, previous);
        return previous.promise;
      }
      state.misses++;
      // Pending builds are not evicted/restarted. Admission beyond their bound is uncached.
      if (state.entries.size >= capacity) {
        for (const [oldKey, entry] of state.entries) {
          if (entry.ready) { state.entries.delete(oldKey); break; }
        }
      }
      const cached = state.entries.size < capacity;
      const generation = state;
      const admitted = JSON.parse(descriptorKey);
      const entry = { promise: null, ready: false, layoutKeys: admitted.bindGroups.map(canonical) };
      const clock = () => { try { const value = now(); return Number.isFinite(value) ? value : null; } catch { return null; } };
      const publish = event => { try {
        const result = onCompilePhase(Object.freeze(event));
        if (result && typeof result.then === 'function') Promise.resolve(result).catch(() => {});
      } catch { /* Diagnostics cannot retire a valid pipeline. */ } };
      const measure = onCompilePhase ? async (phase, work) => {
        const started = clock(); publish({ phase, state: 'started', wallMs: null });
        const done = state => { const ended = clock(); publish({ phase, state,
          wallMs: started !== null && ended !== null && ended >= started ? ended - started : null }); };
        try { const value = await work(); done('ready'); return value; }
        catch (error) { done('error'); throw error; }
      } : (_phase, work) => work();
      entry.promise = Promise.resolve().then(async () => {
        if (generation.retired) throw Error('Pipeline cache device is retired');
        assertOpen?.();
        const groups = admitted.bindGroups.map(group => layout(state, device, group));
        const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: groups });
        const module = await measure('module-validation', async () => {
          const module = device.createShaderModule({ code });
          const diagnostics = await module.getCompilationInfo();
          const errors = diagnostics.messages.filter(message => message.type === 'error');
          if (errors.length) throw Error(errors.map(message => message.message).join('\n'));
          return module;
        });
        if (generation.retired) throw Error('Pipeline cache device is retired');
        assertOpen?.();
        const pipeline = await measure('pipeline-creation', () => device.createComputePipelineAsync({ layout: pipelineLayout,
          compute: { module, entryPoint: admitted.entryPoint, constants: admitted.constants } }));
        if (generation.retired) throw Error('Pipeline cache device is retired');
        entry.ready = true;
        return pipeline;
      }).catch(error => {
        if (state.entries.get(key) === entry) state.entries.delete(key);
        throw error;
      }).finally(() => pruneLayouts(state));
      if (cached) state.entries.set(key, entry);
      pruneLayouts(state);
      return entry.promise;
    }
    function retire(device) {
      const state = devices.get(device);
      if (!state) return;
      state.retired = true; state.entries.clear(); state.layouts.clear();
    }
    function snapshot(device) {
      const state = devices.get(device);
      return state ? Object.freeze({ entries: state.entries.size, hits: state.hits, misses: state.misses,
        retired: state.retired, layouts: state.layouts.size, pending: [...state.entries.values()].filter(entry => !entry.ready).length })
        : Object.freeze({ entries: 0, hits: 0, misses: 0, retired: false, layouts: 0, pending: 0 });
    }
    return Object.freeze({ getCompute, retire, snapshot });
  }
  window.EngineWebGPUPipelineCache = Object.freeze({ create });
})();
