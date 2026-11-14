/** Document-owned device and immutable pipelines; scene resources remain scene-owned. */
(function () {
  function compilationPhasesRequested(context = typeof location === 'undefined' ? null : location) {
    if(!context||!['localhost','127.0.0.1','[::1]'].includes(context.hostname))return false;
    const params=new URLSearchParams(context.search||'');
    return params.getAll('framePerf').length===1&&params.get('framePerf')==='1'
      &&params.getAll('compilePhasePerf').length===1&&params.get('compilePhasePerf')==='1';
  }
  function create({ cache = window.EngineWebGPUPipelineCache.create({observeCompilation:compilationPhasesRequested()}) } = {}) {
    let current = null;
    let acquiring = false;
    let created = 0;
    let acquisitions = 0;
    function destroy(record) {
      if (record.dead) return;
      record.dead = true;
      cache.retire(record.device);
      if (current === record) current = null;
      record.device.destroy();
    }
    async function acquire({ gpu, wantGpuTiming = false, signal } = {}) {
      if (acquiring || current?.leased) throw Error('WebGPU scene device already leased');
      acquiring = true;
      try {
        signal?.throwIfAborted();
        if (current && current.timingRequested !== wantGpuTiming) destroy(current);
        if (!current) {
          const adapter = await gpu.requestAdapter();
          signal?.throwIfAborted();
          if (!adapter) throw Error('WebGPU adapter not found');
          const canTimestamp = !!(wantGpuTiming && adapter.features?.has?.('timestamp-query'));
          const device = await adapter.requestDevice({
            requiredFeatures: canTimestamp ? ['timestamp-query'] : [],
            requiredLimits: { maxStorageTexturesPerShaderStage: Math.min(8, adapter.limits.maxStorageTexturesPerShaderStage) },
          });
          const record = { device, id: ++created, timingRequested: wantGpuTiming,
            canTimestamp, leased: false, dead: false, onLost: null };
          current = record;
          device.addEventListener('uncapturederror', event => {
            console.error('WebGPU uncaptured error:', event.error);
          });
          device.lost.then(() => {
            record.dead = true;
            cache.retire(device);
            if (current === record) current = null;
            const notify = record.onLost;
            record.onLost = null;
            notify?.();
          });
        }
        signal?.throwIfAborted();
        const record = current;
        if (!record || record.dead) throw Error('WebGPU session device lost during acquisition');
        record.leased = true;
        const leaseId = ++acquisitions;
        let released = null;
        console.info(`[WebGPU session] acquire lease=${leaseId} device=${record.id}`);
        return Object.freeze({ device: record.device, canTimestamp: record.canTimestamp,
          pipelineCache: cache,
          onDeviceLost(callback) {
            if (released || record.dead) return;
            record.onLost = callback;
          },
          // The caller must first stop/drain all compiler and scene-owned jobs.
          release({ discard = false } = {}) {
            if (released) return released;
            record.onLost = null;
            released = (async () => {
              try { await record.device.queue.onSubmittedWorkDone(); }
              catch { discard = true; }
              record.leased = false;
              if (discard) destroy(record);
              console.info(`[WebGPU session] release lease=${leaseId} device=${record.id} cache=${JSON.stringify(cache.snapshot(record.device))}`);
            })();
            return released;
          },
        });
      } finally { acquiring = false; }
    }
    function snapshot() {
      return Object.freeze({ devicesCreated: created, acquisitions, acquiring,
        deviceId: current?.id ?? null, leased: !!current?.leased,
        cache: current ? cache.snapshot(current.device) : null });
    }
    return Object.freeze({ acquire, snapshot });
  }
  const session = create();
  window.EngineWebGPUDeviceSession = Object.freeze({ create, compilationPhasesRequested, ...session });
})();
