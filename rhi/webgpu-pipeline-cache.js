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

  function create({ capacity = 64, observeCompilation = false, clock = () => performance.now() } = {}) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw TypeError('Positive pipeline cache capacity required');
    if (typeof observeCompilation !== 'boolean' || typeof clock !== 'function') throw TypeError('Compilation observation boolean and clock function required');
    const devices = new WeakMap();
    // Host API receipt intervals, not isolated driver CPU time or GPU execution.
    function stamp(state, phase) {
      try {
        const time = clock();
        if (typeof time !== 'number' || !Number.isFinite(time)) throw 'nonfinite clock';
        if (state.phases.last !== null && time < state.phases.last) throw 'backward clock';
        state.phases.last = time; return time;
      } catch (error) {
        phase.timingError ??= error === 'nonfinite clock' || error === 'backward clock' ? error : 'clock threw';
        return null;
      }
    }
    function beginPhase(state, op, sourceChars, entryPoint = null) {
      if (!observeCompilation) return null;
      const phase = { id: ++state.phases.next, op, entryPoint, sourceChars, status: 'pending',
        startedMs: null, durationMs: null, timingError: null };
      phase.startedMs = stamp(state, phase);
      if (state.phases.records.length === 128) { state.phases.records.shift(); state.phases.dropped++; }
      state.phases.records.push(phase); return phase;
    }
    function endPhase(state, phase, status) {
      if (!phase) return;
      const end = stamp(state, phase); phase.status = status;
      if (phase.timingError === null && phase.startedMs !== null && end !== null) {
        const duration = end - phase.startedMs;
        if (Number.isFinite(duration)) phase.durationMs = duration;
        else phase.timingError = 'nonfinite duration';
      }
      if (phase.timingError !== null) { phase.startedMs = null; phase.durationMs = null; }
    }
    function syncPhase(state, op, sourceChars, work) {
      const phase = beginPhase(state, op, sourceChars);
      try { const result = work(); endPhase(state, phase, 'fulfilled'); return result; }
      catch (error) { endPhase(state, phase, 'rejected'); throw error; }
    }
    async function asyncPhase(state, op, sourceChars, entryPoint, work, stageId = null) {
      const phase = beginPhase(state, op, sourceChars, entryPoint);
      if (phase && stageId !== null) phase.stageId = stageId;
      try { const result = await work(); endPhase(state, phase, 'fulfilled'); return result; }
      catch (error) { endPhase(state, phase, 'rejected'); throw error; }
    }
    function phaseSnapshot(state) {
      return Object.freeze({ dropped: state?.phases.dropped ?? 0,
        records: Object.freeze((state?.phases.records ?? []).map(phase => Object.freeze({ ...phase }))) });
    }
    const counters = () => ({ pendingHits: 0, readyHits: 0, evictions: 0,
      uncachedBuilds: 0, activeBuilds: 0, peakActiveBuilds: 0,
      moduleRequests: 0, pipelineRequests: 0, rejectedBuilds: 0 });
    function record(device) {
      if (!device || typeof device.createComputePipelineAsync !== 'function') throw TypeError('WebGPU device required');
      let state = devices.get(device);
      if (!state) {
        state = { entries: new Map(), inFlight: new Map(), modules: new Map(), layouts: new Map(), retired: false, hits: 0, misses: 0,
          counters: counters(), ...(observeCompilation ? { phases: { records: [], dropped: 0, next: 0, last: null } } : {}) };
        devices.set(device, state);
        device.lost?.then(() => { state.retired = true; state.entries.clear(); state.inFlight.clear(); state.modules.clear(); state.layouts.clear(); });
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
      const entries = [...state.entries.values(), ...state.inFlight.values()];
      const used = new Set(entries.flatMap(entry => entry.layoutKeys));
      for (const key of state.layouts.keys()) if (!used.has(key)) state.layouts.delete(key);
      const sources = new Set(entries.map(entry => entry.code));
      for (const code of state.modules.keys()) if (!sources.has(code)) state.modules.delete(code);
    }
    function shaderModule(state, device, code) {
      const previous = state.modules.get(code);
      if (previous) return previous;
      const promise = (async () => {
        if (state.retired) throw Error('Pipeline cache device is retired');
        state.counters.moduleRequests++;
        const module = observeCompilation
          ? syncPhase(state, 'createShaderModule', code.length, () => device.createShaderModule({ code }))
          : device.createShaderModule({ code });
        const diagnostics = observeCompilation
          ? await asyncPhase(state, 'getCompilationInfo', code.length, null, () => module.getCompilationInfo())
          : await module.getCompilationInfo();
        const errors = diagnostics.messages.filter(message => message.type === 'error');
        if (errors.length) throw Error(errors.map(message => message.message).join('\n'));
        return module;
      })().catch(error => {
        if (state.modules.get(code) === promise) state.modules.delete(code);
        throw error;
      });
      state.modules.set(code, promise);
      return promise;
    }
    function getCompute(device, { code, entryPoint, bindGroups, constants = {}, assertOpen, diagnosticStageId } = {}) {
      const stageId = typeof diagnosticStageId === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(diagnosticStageId)
        ? diagnosticStageId : null;
      const state = record(device);
      if (typeof code !== 'string' || !code || typeof entryPoint !== 'string' || !entryPoint
        || !Array.isArray(bindGroups) || bindGroups.length > (device.limits?.maxBindGroups ?? 4)) {
        throw TypeError('Source, entry point and bounded explicit group descriptors required');
      }
      if (assertOpen != null && typeof assertOpen !== 'function') throw TypeError('Synchronous consumer assertion required');
      const descriptorKey = canonical({ entryPoint, bindGroups, constants });
      // Use exact source, not a collision-prone short hash. Device identity separates features/backends.
      const key = JSON.stringify([code, descriptorKey]);
      const previous = state.entries.get(key) ?? state.inFlight.get(key);
      if (previous) {
        if (!previous.ready) previous.guards.add(assertOpen ?? null);
        state.hits++;
        state.counters[previous.ready ? 'readyHits' : 'pendingHits']++;
        if (state.entries.has(key)) { state.entries.delete(key); state.entries.set(key, previous); }
        return previous.promise;
      }
      const admitted = JSON.parse(descriptorKey);
      const entry = { code, promise: null, ready: false, guards: new Set([assertOpen ?? null]),
        layoutKeys: admitted.bindGroups.map(canonical) };
      // Immutable compilation is shared by device, not owned by its first scene.
      function requireConsumer() {
        if (state.retired) throw Error('Pipeline cache device is retired');
        let failure;
        for (const guard of [...entry.guards]) {
          try {
            const result = guard?.();
            if (result && typeof result.then === 'function') {
              Promise.resolve(result).catch(() => {});
              throw TypeError('Synchronous consumer assertion required');
            }
            if (state.retired) throw Error('Pipeline cache device is retired');
            return;
          }
          catch (error) { failure ??= error; }
        }
        throw failure ?? Error('Pipeline compilation has no live consumer');
      }
      state.misses++;
      // Overflow is not retained after settlement, but identical live work is always shared.
      if (state.entries.size >= capacity) {
        for (const [oldKey, entry] of state.entries) {
          if (entry.ready) { state.entries.delete(oldKey); state.counters.evictions++; break; }
        }
      }
      const cached = state.entries.size < capacity;
      if (!cached) state.counters.uncachedBuilds++;
      state.counters.activeBuilds++;
      state.counters.peakActiveBuilds = Math.max(state.counters.peakActiveBuilds, state.counters.activeBuilds);
      const generation = state;
      entry.promise = Promise.resolve().then(async () => {
        if (generation.retired) throw Error('Pipeline cache device is retired');
        requireConsumer();
        const groups = admitted.bindGroups.map(group => layout(state, device, group));
        const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: groups });
        const module = await shaderModule(state, device, code);
        if (generation.retired) throw Error('Pipeline cache device is retired');
        requireConsumer();
        state.counters.pipelineRequests++;
        const pipelineDescriptor = { layout: pipelineLayout,
          compute: { module, entryPoint: admitted.entryPoint, constants: admitted.constants } };
        const pipeline = observeCompilation
          ? await asyncPhase(state, 'createComputePipelineAsync', code.length, admitted.entryPoint,
            () => device.createComputePipelineAsync(pipelineDescriptor), stageId)
          : await device.createComputePipelineAsync(pipelineDescriptor);
        if (generation.retired) throw Error('Pipeline cache device is retired');
        entry.ready = true;
        return pipeline;
      }).catch(error => {
        state.counters.rejectedBuilds++;
        if (state.entries.get(key) === entry) state.entries.delete(key);
        throw error;
      }).finally(() => {
        if (state.inFlight.get(key) === entry) state.inFlight.delete(key);
        entry.guards.clear(); state.counters.activeBuilds--; pruneLayouts(state);
      });
      state.inFlight.set(key, entry);
      if (cached) state.entries.set(key, entry);
      pruneLayouts(state);
      return entry.promise;
    }
    function retire(device) {
      const state = devices.get(device);
      if (!state) return;
      state.retired = true; state.entries.clear(); state.inFlight.clear(); state.modules.clear(); state.layouts.clear();
    }
    function snapshot(device) {
      const state = devices.get(device);
      return state ? Object.freeze({ entries: state.entries.size, hits: state.hits, misses: state.misses,
        retired: state.retired, layouts: state.layouts.size, pending: [...state.entries.values()].filter(entry => !entry.ready).length,
        ...state.counters, ...(observeCompilation ? { compilationPhases: phaseSnapshot(state) } : {}) })
        : Object.freeze({ entries: 0, hits: 0, misses: 0, retired: false, layouts: 0, pending: 0, ...counters(),
          ...(observeCompilation ? { compilationPhases: phaseSnapshot(null) } : {}) });
    }
    return Object.freeze({ getCompute, retire, snapshot });
  }
  window.EngineWebGPUPipelineCache = Object.freeze({ create });
})();
