(function () {
  // Opt-in QA only: gate BEFORE any status read/allocation. enabled!==true → null
  // and zero reader calls. Copies scalar publication IDs; not GPU completion.
  function captureQaRocketFrameBoundaryIfEnabled(enabled, readers) {
    if (enabled !== true) return null;
    const reliefStatus = readers.getReliefSourceStatus?.() ?? null;
    const transmissionStatus = readers.getTransmissionStatus?.() ?? null;
    const coreStatus = readers.getCoreStatus?.() ?? null;
    const coreReady = readers.isCoreReady?.() === true;
    const method3Status = readers.method3Status ?? null;
    const frame = readers.frame ?? null;
    return Object.freeze({
      scope: 'same-frame RHI beginFrame boundary; command submission is not GPU completion',
      relief: reliefStatus ? Object.freeze({
        publication: reliefStatus.publication,
        current: reliefStatus.current,
        requested: reliefStatus.requested,
        state: reliefStatus.state,
        waitingFor: reliefStatus.waitingFor ?? null,
        consumed: readers.reliefConsumed === true,
      }) : null,
      method3: method3Status ? Object.freeze({
        source: method3Status.published ?? method3Status.key ?? null,
        pending: method3Status.pending ?? null,
        transition: method3Status.transition ?? null,
        readiness: method3Status.drawAllowed === true ? 'ready'
          : method3Status.pending ? 'pending' : (method3Status.transition ?? null),
        requestedMethod: method3Status.requestedMethod,
        effectiveMethod: method3Status.effectiveMethod ?? null,
        drawAllowed: method3Status.drawAllowed === true,
        keepPlaying: method3Status.keepPlaying === true,
        holdLastFrame: method3Status.holdLastFrame === true,
      }) : null,
      requestedShadowMethod: frame?.requestedShadowMethod,
      effectiveShadowMethod: frame?.shadowMethod,
      transmission: transmissionStatus ? Object.freeze({
        state: transmissionStatus.state ?? null,
        ready: transmissionStatus.ready === true,
      }) : null,
      transmissionObservation: readers.getTransmissionObservation?.() ?? null,
      reflections: readers.getReflectionCompilationStatus?.() ?? null,
      core: Object.freeze({
        state: coreStatus?.state ?? (coreReady ? 'ready' : null),
        ready: coreReady,
      }),
      skipSceneRender: frame?.skipSceneRender === true,
    });
  }

  const { limitBitmapForTexture, viewCameraBasis } = window.EngineRHIUtils;
  const { createWebGPUSceneTextures } = window.EngineWebGPUTextures;
  const { createWebGPUSceneBuffers } = window.EngineWebGPUSceneBuffers;
  const { createWebGPUPostPipelines } = window.EngineWebGPUPipelines;
  const { createWebGPUProRenderPipelines } = window.EngineWebGPUProPipelines;
  const { writeWebGPUUniforms, nextStochasticSampleTick } = window.EngineWebGPUUniforms;
  const { createWebGPUFrameTargets } = window.EngineWebGPUFrameTargets;

  const FRAME_GPU_TIMING_SLOTS = 8;
  const TIMESTAMP_BYTES = 8;
  const QUERIES_PER_SLOT = 2;
  // resolveQuerySet destinationOffset must be a multiple of 256.
  const RESOLVE_SLOT_BYTES = 256;

  function framePerfGpuTimingRequested() {
    try {
      return typeof location !== 'undefined'
        && new URLSearchParams(location.search || '').get('framePerf') === '1';
    } catch (_) {
      return false;
    }
  }

  function gpuTimingCorrelationRequested(search) {
    try {
      const raw = search != null
        ? search
        : (typeof location !== 'undefined' && location && typeof location.search === 'string'
          ? location.search
          : '');
      const params = new URLSearchParams(raw);
      return params.getAll('gpuTimingCorrelation').length === 1
        && params.get('gpuTimingCorrelation') === '1';
    } catch (_) {
      return false;
    }
  }

  // Producer allowlist only — host scene/solver/camera and viewReliefSchema are not RHI-owned.
  // reliefPublication = getReliefSourceStatus().publication at submit; actualSceneDraw =
  // completed canonical scene draw in this encoder (see resolveActualSceneDrawWitness).
  // atmosphereAssembledWgslSha256 = exact assembled atmosphere WGSL SHA-256 only when
  // this timed encoder recorded base pass key `pro-atmosphere`. Active-bank ready
  // alone is insufficient (cloud substitute, aerial compare/field, preview,
  // disabled atmosphere, no-view). Pending/missing/ambiguous → null; never another bank.
  // Missing/unknown stay null (fail closed).
  // True only after at least one drawView on a core-ready frame that was not skipped.
  // Excludes no-view, progressive preview, hold/framegen skip, and aborted encoders
  // (abort throws before this stamp). Not merely !skipSceneRender.
  function resolveActualSceneDrawWitness({ frame, coreReady, drawnViewCount }) {
    if (!frame || typeof frame !== 'object') return null;
    if (frame.skipSceneRender === true) return false; // hold / framegen / reset skip
    if (coreReady !== true) return false; // progressive preview is not canonical
    if (!(drawnViewCount > 0)) return false; // no-view (endFrame may still synthesize post)
    return true;
  }

  // Bind base assembled-WGSL digest to timed encoder pass evidence only.
  // Fail closed: absent labels, no base key, cloud substitute, aerial compare/field.
  function resolveAtmosphereAssembledWgslSha256Submit({ digest, encodedPassLabels }) {
    if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) return null;
    if (!Array.isArray(encodedPassLabels) || encodedPassLabels.length === 0) return null;
    let sawBase = false;
    for (let i = 0; i < encodedPassLabels.length; i++) {
      const label = encodedPassLabels[i];
      if (label === 'pro-atmosphere') {
        sawBase = true;
        continue;
      }
      if (label === 'pro-atmosphereClouds'
        || label === 'aerial-comparison-canonical'
        || label === 'aerial-field-produce'
        || label === 'aerial-field-resolve') {
        return null;
      }
    }
    return sawBase ? digest : null;
  }

  function snapshotGpuTimingSubmitContext(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const context = Object.create(null);
    for (const key of ['reliefCurrent', 'reliefRequested', 'reliefState', 'reflectionBase']) {
      context[key] = typeof input[key] === 'string' ? input[key].replace(/[\r\n\t]/g, ' ').slice(0, 64) : null;
    }
    for (const key of ['renderWidth', 'renderHeight', 'displayWidth', 'displayHeight']) {
      context[key] = Number.isFinite(input[key]) ? input[key] : null;
    }
    context.stereo = typeof input.stereo === 'boolean' ? input.stereo : null;
    context.atmosphereReady = typeof input.atmosphereReady === 'boolean' ? input.atmosphereReady : null;
    context.reliefPublication = Number.isSafeInteger(input.reliefPublication)
      ? input.reliefPublication
      : null;
    context.actualSceneDraw = typeof input.actualSceneDraw === 'boolean'
      ? input.actualSceneDraw
      : null;
    // Assembled WGSL source digest only (not GPU binary); invalid/pending → null.
    context.atmosphereAssembledWgslSha256 = typeof input.atmosphereAssembledWgslSha256 === 'string'
      && /^[0-9a-f]{64}$/.test(input.atmosphereAssembledWgslSha256)
      ? input.atmosphereAssembledWgslSha256
      : null;
    return Object.freeze(context);
  }

  function framePerfPassLimit(search = '') {
    const params = new URLSearchParams(search);
    const staged = ['direct', 'glass', 'specular'].includes(params.get('gpuStagePerf'));
    return staged && params.get('framePerf') === '1' && params.get('gpuPassPerf') === '1'
      ? 240 : 96;
  }

  function timestampsToFrameMs(tBegin, tEnd, timestampPeriod) {
    const period = +timestampPeriod;
    if (!Number.isFinite(period) || period <= 0) return NaN;
    const begin = typeof tBegin === 'bigint' ? tBegin : BigInt(tBegin);
    const end = typeof tEnd === 'bigint' ? tEnd : BigInt(tEnd);
    if (end < begin) return NaN;
    const delta = end - begin;
    // Number(delta) is safe for frame-scale timestamps (ms range after conversion).
    const ns = Number(delta) * period;
    if (!Number.isFinite(ns) || ns < 0) return NaN;
    return ns / 1e6;
  }

  function createGpuTimingSlots(slotCount = FRAME_GPU_TIMING_SLOTS) {
    const count = Math.max(1, slotCount | 0);
    const busy = new Uint8Array(count);
    return {
      capacity: count,
      acquire() {
        for (let i = 0; i < count; i++) {
          if (!busy[i]) {
            busy[i] = 1;
            return i;
          }
        }
        return -1;
      },
      release(slot) {
        if (slot >= 0 && slot < count) busy[slot] = 0;
      },
      reset() {
        busy.fill(0);
      },
      busyCount() {
        let n = 0;
        for (let i = 0; i < count; i++) n += busy[i];
        return n;
      },
    };
  }

  /**
   * Opt-in full-encoder GPU timer using pass timestampWrites bookends.
   * Captures scene/character/post/blit work recorded on the same encoder.
   * Readback is async after submit; never awaits GPU in the render path.
   */
  function createGpuFrameTimer({
    device,
    queue,
    slotCount = FRAME_GPU_TIMING_SLOTS,
    timestampPeriod = 1,
    onSample,
    passTiming = false,
    maxTimedPasses = 96,
    correlateSubmitContext = false,
  }) {
    const slots = createGpuTimingSlots(slotCount);
    const passLimit = passTiming ? Math.max(1, Math.min(240, maxTimedPasses | 0)) : 0;
    const queriesPerSlot = QUERIES_PER_SLOT + passLimit * 2;
    const resolveSlotBytes = Math.ceil(queriesPerSlot * TIMESTAMP_BYTES / 256) * 256;
    const passRecords = Array.from({ length: slots.capacity }, () => []);
    const passOverflow = new Uint8Array(slots.capacity);
    // Opt-in only: no default per-slot context ring allocation.
    const submitContexts = correlateSubmitContext
      ? Array.from({ length: slots.capacity }, () => null)
      : null;
    const querySet = device.createQuerySet({
      label: 'frame-gpu-timing',
      type: 'timestamp',
      count: slots.capacity * queriesPerSlot,
    });
    const resolveBuffer = device.createBuffer({
      label: 'frame-gpu-timing-resolve',
      size: slots.capacity * resolveSlotBytes,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    });
    const readbacks = Array.from({ length: slots.capacity }, (_, i) => device.createBuffer({
      label: `frame-gpu-timing-readback-${i}`,
      size: queriesPerSlot * TIMESTAMP_BYTES,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    }));
    let activeSlot = -1;
    let disposed = false;
    const period = +timestampPeriod || 1;

    function clearSubmitContext(slot) {
      if (submitContexts && slot >= 0 && slot < submitContexts.length) submitContexts[slot] = null;
    }

    function deliverSample(gpuFrameMs, times, slot, submitContext) {
      if (!Number.isFinite(gpuFrameMs) || typeof onSample !== 'function') return;
      const gpuPassMs = Object.create(null);
      for (let i = 0; i < passRecords[slot].length; i++) {
        const ms = timestampsToFrameMs(times[2 + i * 2], times[3 + i * 2], period);
        if (!Number.isFinite(ms)) continue;
        const label = passRecords[slot][i];
        gpuPassMs[label] = (gpuPassMs[label] || 0) + ms;
      }
      onSample(Object.freeze({
        gpuFrameMs,
        ...(passLimit ? { gpuPassMs: Object.freeze(gpuPassMs),
          gpuPassTruncated: !!passOverflow[slot] } : {}),
        ...(submitContexts ? { context: submitContext } : {}),
      }));
    }

    return {
      correlateSubmitContext: !!correlateSubmitContext,
      wrapEncoder(rawEncoder) {
        // Record pass labels for timestamped passes and/or correlation digest guards.
        const recordLabels = passLimit > 0 || correlateSubmitContext;
        if (!recordLabels) return rawEncoder;
        const labelCap = passLimit > 0 ? passLimit : 240;
        const forwarded = new Map();
        return new Proxy(rawEncoder, {
          get(target, key) {
            if (forwarded.has(key)) return forwarded.get(key);
            const value = Reflect.get(target, key, target);
            if (typeof value !== 'function') return value;
            const fn = key === 'beginComputePass' || key === 'beginRenderPass'
              ? (descriptor = {}) => {
                // Never steal caller-owned queries or the frame bookend queries.
                if (disposed || activeSlot < 0 || descriptor.timestampWrites) {
                  return value.call(target, descriptor);
                }
                const records = passRecords[activeSlot];
                if (records.length >= labelCap) {
                  if (passLimit > 0) passOverflow[activeSlot] = 1;
                  return value.call(target, descriptor);
                }
                const label = String(descriptor.label || key).slice(0, 128);
                if (passLimit > 0) {
                  const index = activeSlot * queriesPerSlot + 2 + records.length * 2;
                  const pass = value.call(target, { ...descriptor, timestampWrites: {
                    querySet, beginningOfPassWriteIndex: index, endOfPassWriteIndex: index + 1,
                  } });
                  records.push(label);
                  return pass;
                }
                // correlateSubmitContext without pass timing: label evidence only.
                records.push(label);
                return value.call(target, descriptor);
              }
              : value.bind(target);
            forwarded.set(key, fn);
            return fn;
          },
        });
      },
      beginEncoder(encoder) {
        if (disposed || !encoder || activeSlot >= 0) return;
        const slot = slots.acquire();
        if (slot < 0) return;
        activeSlot = slot;
        passRecords[slot].length = 0;
        passOverflow[slot] = 0;
        clearSubmitContext(slot);
        const pass = encoder.beginComputePass({
          label: 'frame-gpu-time-begin',
          timestampWrites: {
            querySet,
            beginningOfPassWriteIndex: slot * queriesPerSlot,
          },
        });
        pass.end();
      },
      endEncoder(encoder) {
        if (disposed || !encoder || activeSlot < 0) return -1;
        const slot = activeSlot;
        activeSlot = -1;
        const pass = encoder.beginComputePass({
          label: 'frame-gpu-time-end',
          timestampWrites: {
            querySet,
            endOfPassWriteIndex: slot * queriesPerSlot + 1,
          },
        });
        pass.end();
        const resolveOffset = slot * resolveSlotBytes;
        // Only timestamped passes consume query pairs; label-only correlate records do not.
        const timedPassCount = passLimit > 0 ? passRecords[slot].length : 0;
        const queryCount = 2 + timedPassCount * 2;
        encoder.resolveQuerySet(
          querySet,
          slot * queriesPerSlot,
          queryCount,
          resolveBuffer,
          resolveOffset,
        );
        encoder.copyBufferToBuffer(
          resolveBuffer,
          resolveOffset,
          readbacks[slot],
          0,
          queryCount * TIMESTAMP_BYTES,
        );
        return slot;
      },
      // Same-slot encoder pass labels (timestamped and/or correlate label evidence).
      encodedPassLabels(slot) {
        if (disposed || slot < 0 || slot >= passRecords.length) return null;
        return passRecords[slot].slice();
      },
      afterSubmit(slot, submitContext) {
        if (disposed || slot < 0) return;
        if (submitContexts) {
          submitContexts[slot] = snapshotGpuTimingSubmitContext(submitContext);
        }
        const buf = readbacks[slot];
        Promise.resolve(buf.mapAsync(GPUMapMode.READ)).then(() => {
          if (disposed) {
            try { buf.unmap(); } catch (_) { /* ignore */ }
            clearSubmitContext(slot);
            slots.release(slot);
            return;
          }
          try {
            const timedPassCount = passLimit > 0 ? passRecords[slot].length : 0;
            const copy = buf.getMappedRange(0, (2 + timedPassCount * 2) * TIMESTAMP_BYTES).slice(0);
            const times = new BigUint64Array(copy);
            const context = submitContexts ? submitContexts[slot] : undefined;
            deliverSample(timestampsToFrameMs(times[0], times[1], period), times, slot, context);
          } finally {
            try { buf.unmap(); } catch (_) { /* ignore */ }
            clearSubmitContext(slot);
            slots.release(slot);
          }
        }).catch(() => {
          clearSubmitContext(slot);
          slots.release(slot);
        });
      },
      cancelActive() {
        if (activeSlot >= 0) {
          clearSubmitContext(activeSlot);
          slots.release(activeSlot);
          activeSlot = -1;
        }
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        this.cancelActive();
        if (submitContexts) {
          for (let i = 0; i < submitContexts.length; i++) submitContexts[i] = null;
        }
        slots.reset();
        try { querySet.destroy?.(); } catch (_) { /* ignore */ }
        try { resolveBuffer.destroy(); } catch (_) { /* ignore */ }
        for (const buf of readbacks) {
          try { buf.destroy(); } catch (_) { /* ignore */ }
        }
      },
      get disposed() {
        return disposed;
      },
      busyCount() {
        return slots.busyCount();
      },
    };
  }

  function notifyGpuTimingCapability(capability) {
    const api = window.EngineFramePerf;
    if (api && typeof api.setGpuTimingCapability === 'function') {
      api.setGpuTimingCapability(capability);
    }
  }

  function notifyGpuSample(sample) {
    const api = window.EngineFramePerf;
    if (api && typeof api.noteGpuSample === 'function') {
      api.noteGpuSample(sample);
    }
  }

  window.EngineWebGPUFrameTiming = {
    FRAME_GPU_TIMING_SLOTS,
    RESOLVE_SLOT_BYTES,
    framePerfGpuTimingRequested,
    gpuTimingCorrelationRequested,
    snapshotGpuTimingSubmitContext,
    timestampsToFrameMs,
    createGpuTimingSlots,
    createGpuFrameTimer,
  };

async function createWebGPURHI(canvas, {
    maxSpheres, maxBoxes = 32, maxLineLights = 8,
    reliefSourceCapability = 'full',
    reliefSourcePolicy = reliefSourceCapability === 'point-pair-v3-v4' ? 'point-pair' : 'legacy',
    progressiveCore = false, lazyPrimaryTransmission = false, adaptiveAerialField = false, atmosphereQueryBudget = 0,
    rocketDirectMethod3 = false,
    rocketDirectMethod3InitialMethod = undefined,
    primaryHitDiagnostics = false, primaryGlassDemand = false,
    groundTextureURL, nightTextureURL, labTextureURLs,
    primaryTransmission = true, primaryWater = true, worldGeometry = true, orbitalGeometry = true,
    staticSunShadows = false,
    cascadedSunShadows = false,
    lineLighting = true, glassSkyStage = false, globalRelief = false,
    cooperativeAtmosphere = false, cloudTransport = true, lazyCloudTransport = false,
    characterMappedUploads = false, characterUploadAdmission = false,
    characterGpuRefit = false, onCharacterShadowFallback = null,
    initialSpecular = true, initialGlossy = true, forceGlossy = false,
    initialIndirect = true, forceIndirect = false, onStage: reportStage, signal,
    proPrimarySkyMiss = worldGeometry === true && cooperativeAtmosphere === false,
  }) {
    if (typeof adaptiveAerialField !== 'boolean') throw TypeError('Adaptive aerial field must be boolean');
    if (!Number.isFinite(atmosphereQueryBudget) || atmosphereQueryBudget < 0 || atmosphereQueryBudget > 1e-4)
      throw TypeError('Atmosphere query budget must be in 0..1e-4');
    if (typeof staticSunShadows !== 'boolean') throw TypeError('Static Sun shadow capability must be boolean');
    if (typeof cascadedSunShadows !== 'boolean'||cascadedSunShadows&&!staticSunShadows) throw TypeError('Cascaded shadows require static Sun shadows');
    if (!['full', 'overview-v1', 'regional-v1', 'single-point-v3', 'point-pair-v3-v4'].includes(reliefSourceCapability)
        || reliefSourceCapability !== 'full' && (!globalRelief || !worldGeometry)) throw TypeError('Relief source capability');
    if (!['legacy', 'point-pair', 'adaptive'].includes(reliefSourcePolicy)
        || reliefSourcePolicy !== 'legacy' && (!globalRelief || !worldGeometry)) throw TypeError('Relief source policy');
    if (typeof progressiveCore !== 'boolean') throw TypeError('Progressive core capability must be boolean');
    if (typeof rocketDirectMethod3 !== 'boolean') throw TypeError('rocketDirectMethod3 must be boolean');
    if (rocketDirectMethod3InitialMethod !== undefined
        && (typeof rocketDirectMethod3InitialMethod !== 'number'
          || !Number.isFinite(rocketDirectMethod3InitialMethod))) {
      throw TypeError('rocketDirectMethod3InitialMethod must be a finite number when provided');
    }
    if (typeof lazyPrimaryTransmission !== 'boolean' || lazyPrimaryTransmission && (!primaryTransmission || primaryGlassDemand)) throw TypeError('Lazy primary transmission capability');
    if (typeof primaryGlassDemand !== 'boolean' || primaryGlassDemand && !primaryTransmission) throw TypeError('Primary Glass demand capability');
    if (typeof proPrimarySkyMiss !== 'boolean' || proPrimarySkyMiss && cooperativeAtmosphere) throw TypeError('Pro primary sky ownership');
    if (typeof primaryTransmission !== 'boolean') throw new TypeError('primaryTransmission must be boolean');
    if (typeof primaryHitDiagnostics !== 'boolean') throw new TypeError('Primary hit diagnostics must be boolean');
    if (typeof primaryWater !== 'boolean') throw new TypeError('primaryWater must be boolean');
    if (typeof cloudTransport !== 'boolean') throw TypeError('cloudTransport must be boolean');
    if (typeof lazyCloudTransport !== 'boolean') throw TypeError('lazyCloudTransport must be boolean');
    if (typeof cooperativeAtmosphere !== 'boolean') throw new TypeError('cooperativeAtmosphere must be boolean');
    if (cooperativeAtmosphere && (!worldGeometry || primaryWater)) throw new TypeError('Cooperative atmosphere requires a dry world');
    if (typeof worldGeometry !== 'boolean') throw new TypeError('worldGeometry must be boolean');
    if (typeof orbitalGeometry !== 'boolean') throw new TypeError('orbitalGeometry must be boolean');
    if (typeof globalRelief !== 'boolean') throw new TypeError('globalRelief must be boolean');
    if (typeof lineLighting !== 'boolean') throw new TypeError('lineLighting must be boolean');
    if (typeof initialGlossy !== 'boolean' || typeof forceGlossy !== 'boolean') throw new TypeError('Glossy settings must be boolean');
    if (typeof initialSpecular !== 'boolean') throw new TypeError('Specular settings must be boolean');
    if (typeof initialIndirect !== 'boolean' || typeof forceIndirect !== 'boolean') throw new TypeError('Indirect settings must be boolean');
    if (typeof characterGpuRefit !== 'boolean') throw new TypeError('Character GPU refit capability must be boolean');
    if (typeof characterMappedUploads !== 'boolean' || typeof characterUploadAdmission !== 'boolean') throw new TypeError('Character upload capabilities must be boolean');
    if (characterUploadAdmission && !characterMappedUploads) throw new Error('Upload admission requires mapped character uploads');
    let uploadAdmissionEnabled = characterUploadAdmission;
    if (onCharacterShadowFallback !== null && typeof onCharacterShadowFallback !== 'function') throw new TypeError('Character shadow fallback listener must be a function');
    const wantCharacterGpuRefit = characterGpuRefit;
    const checkOpen = () => signal?.throwIfAborted();
    const onStage = async (label, work) => {
      checkOpen();
      const guardedWork = work ? () => { checkOpen(); return work(); } : undefined;
      const result = reportStage ? await reportStage(label, guardedWork) : await guardedWork?.();
      checkOpen();
      return result;
    };
    checkOpen();
    await onStage?.('WebGPU · init');
    const wantGpuTiming = framePerfGpuTimingRequested();
    const session = window.EngineWebGPUDeviceSession;
    const lease = session ? await session.acquire({ gpu: navigator.gpu, wantGpuTiming, signal }) : null;
    let device = lease?.device;
    let canTimestamp = lease?.canTimestamp ?? false;
    if (!device) {
      const adapter = await navigator.gpu.requestAdapter();
      checkOpen();
      if (!adapter) throw new Error('WebGPU adapter not found');
      canTimestamp = !!(wantGpuTiming && adapter.features?.has?.('timestamp-query'));
      device = await adapter.requestDevice({
        requiredFeatures: canTimestamp ? ['timestamp-query'] : [],
        requiredLimits: { maxStorageTexturesPerShaderStage: Math.min(8, adapter.limits.maxStorageTexturesPerShaderStage) },
      });
    }
    let context, sceneBuffers, sceneTextures, proPipelines, targets;
    let gpuTimer = null;
    let primaryReadback = null;
    let adaptiveAerialOwner = null;
    let transmissionObserver = null, transmissionObserverJob = null, transmissionSampleEncoder = null;
    let exposureMeter = null;
    let refitPass = null, frameAdmission = null, emptyStatus = null, refitStatusMonitor = null;
    let rigidPass=null,rigidPreparation=null,rocketPlumePass=null,rocketPlumePreparation=null;
    let localFogPass=null,localFogPreparation=null,sunLensOwner=null;
    let grassPass=null,grassCover=null,grassContext=null,grassPreparation=null;
    let staticSunPass=null,staticSunPreparation=null,staticSunCaster=null,staticSunSnapshot=null;
    function ensureForestSunMap(viewFrame,commandEncoder,view){
      if(staticSunPass&&!staticSunSnapshot&&viewFrame.enableSun>0.5&&viewFrame.enableShadows>0.5){
        const projection=window.EngineStaticSunShadow.frame({...staticSunCaster,worldSun:viewFrame.sunDir});
        const nearFrame=cascadedSunShadows&&view?window.EngineStaticSunShadow.focusFrame({...staticSunCaster,
          worldSun:viewFrame.sunDir,cameraLocal:window.EngineStaticSunShadow.cameraLocal({...staticSunCaster,view})}):null;
        staticSunSnapshot=staticSunPass.encode(commandEncoder,{geometry:staticSunCaster.geometry,frame:projection,nearFrame});
      }
    }
    function sunReceiver(view,volume,viewFrame){
      if(!staticSunSnapshot||!staticSunCaster)return undefined;
      const receiver=(cascadedSunShadows?window.EngineStaticSunShadow.cascadeReceiver:window.EngineStaticSunShadow.receiver)({shadow:staticSunSnapshot,
        ...(cascadedSunShadows?{nearShadow:staticSunSnapshot.near}:{}),
        anchor:staticSunCaster.anchor,axes:staticSunCaster.axes,
        inputOrigin:volume?volume.center:view.renderOrigin,
        inputOffset:volume?[0,0,0]:view.camPos??{x:0,y:0,z:0},
        ...(volume?{inputBasis:volume.axes.map((axis,i)=>axis.map(v=>v*volume.radii[i]))}:{}),
        enabled:viewFrame.enableShadows>0.5&&viewFrame.enableSun>0.5});
      return{view:staticSunSnapshot.view,nearView:staticSunSnapshot.near?.view,receiver};
    }
    const rigidTextures=new Set();
    const rigidUploads=new Set(),rigidLifetime=new AbortController();
    if(signal?.aborted)rigidLifetime.abort();
    else signal?.addEventListener('abort',()=>rigidLifetime.abort(),{once:true,signal:rigidLifetime.signal});
    try {
    checkOpen();
    context = canvas.getContext('webgpu');
    if (!context) throw new Error('WebGPU context not found');

    const format = navigator.gpu.getPreferredCanvasFormat();
    const sceneFormat = 'rgba16float';
    context.configure({ device, format, alphaMode: 'opaque' });

    if (!lease) device.addEventListener('uncapturederror', (event) => {
      console.error('WebGPU uncaptured error:', event.error);
    });

    let gpuTimingReason = null;
    if (!wantGpuTiming) {
      gpuTimingReason = null;
    } else if (!canTimestamp) {
      gpuTimingReason = 'timestamp-query-unavailable';
      notifyGpuTimingCapability(Object.freeze({
        available: false,
        reason: gpuTimingReason,
      }));
    } else {
      const timestampPeriod = typeof device.queue.getTimestampPeriod === 'function'
        ? device.queue.getTimestampPeriod()
        : 1;
      gpuTimer = createGpuFrameTimer({
        device,
        queue: device.queue,
        slotCount: FRAME_GPU_TIMING_SLOTS,
        timestampPeriod,
        passTiming: new URLSearchParams(location.search || '').get('gpuPassPerf') === '1',
        maxTimedPasses: framePerfPassLimit(location.search || ''),
        correlateSubmitContext: gpuTimingCorrelationRequested(location.search || ''),
        onSample: notifyGpuSample,
      });
      notifyGpuTimingCapability(Object.freeze({
        available: true,
        reason: null,
      }));
      const notifyDeviceLost = () => {
        if (rigidLifetime.signal.aborted) return;
        if (gpuTimer) {
          gpuTimer.dispose();
          gpuTimer = null;
        }
        gpuTimingReason = 'device-lost';
        notifyGpuTimingCapability(Object.freeze({
          available: false,
          reason: gpuTimingReason,
        }));
      };
      if (lease) lease.onDeviceLost(notifyDeviceLost);
      else device.lost.then(notifyDeviceLost).catch(() => { /* ignore */ });
    }

    const uniformBufferSize = 31 * 16;
    const uniformData = new Float32Array(uniformBufferSize / 4);
    const uniformBuffers = Array.from({ length: 3 }, () => device.createBuffer({
      size: uniformBufferSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }));
    // 52 f32: legacy 48 + viewRect (minXY, maxExclusiveXY). Dual snapshot buffers
    // so stereo/compare can write each view once before submit (no overwrite bug).
    const POST_UNIFORM_FLOATS = 52;
    const POST_UNIFORM_BYTES = POST_UNIFORM_FLOATS * 4;
    const MAX_POST_VIEWS = 2;
    const postUniformData = new Float32Array(POST_UNIFORM_FLOATS);
    const postUniformBuffers = Array.from({ length: MAX_POST_VIEWS }, () => device.createBuffer({
      size: POST_UNIFORM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC | GPUBufferUsage.STORAGE,
    }));
    const blitUniformData = new Float32Array(8);
    const blitUniformBuffer = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    let overlayViews = [];
    sceneBuffers = createWebGPUSceneBuffers(device, { maxSpheres, maxBoxes, maxLineLights, globalRelief });
    await onStage?.('Loading textures');
    sceneTextures = await createWebGPUSceneTextures(device, {
      surfaceImagery: worldGeometry,
      groundTextureURL,
      nightTextureURL,
      labTextureURLs,
      characterTextureURLs: {
        color: 'assets/character/textures/spacesuit_3d_model_metallic.PNG',
        normal: 'assets/character/textures/Normal.png',
        metallic: 'assets/character/textures/spacesuit_3d_model_metallic.PNG',
        roughness: 'assets/character/textures/spacesuit_3d_model_roughness.PNG',
      },
      limitBitmapForTexture,
      onStage,
      signal,
    });

    await onStage?.('Compiling shaders');
    let disposed = false;
    await onStage?.('Compiling Pro Render passes…');
    proPipelines = await createWebGPUProRenderPipelines(device, {
      pipelineCache: lease?.pipelineCache ?? null,
      maxSpheres,
      sceneBuffers,
      sceneTextures,
      onStage,
      signal,
      primaryTransmission,
      primaryWater,
      primaryGlassDemand,
      progressiveCore,
      lazyPrimaryTransmission,
      reliefSourceCapability,
      glassSkyStage,
      proPrimarySkyMiss,
      worldGeometry,
      orbitalGeometry,
      globalRelief,
      cooperativeAtmosphere,
      cloudTransport,
      lineLighting,
      sunLensTransmission: staticSunShadows, atmosphereQueryBudget,
      rocketDirectMethod3,
      rocketDirectMethod3InitialMethod,
      // QA-only: async assembled atmosphere WGSL SHA-256 for correlation submit context.
      qaAtmosphereAssembledWgslDigest: gpuTimingCorrelationRequested(location.search || ''),
    });
    sunLensOwner=proPipelines.sunLensLayout?window.EngineSunLensTransmission.create(device,proPipelines.sunLensLayout):null;
    // Do not pass Array.map's index into the optional relief-buffer parameter.
    let proSceneBindGroups = uniformBuffers.map(buffer => proPipelines.createSceneBindGroup(buffer));
    adaptiveAerialOwner = window.EngineAdaptiveAerial.create({ enabled: adaptiveAerialField,
      prepare: () => proPipelines.prepareAerialField(),
      publish: enabled => proPipelines.setAerialFieldEnabled(enabled),
      isClosed: () => disposed || !!signal?.aborted });
    exposureMeter = window.EngineExposureMeter?.create(device, {
      onError: error => console.warn('HDR exposure meter unavailable', error),
    }) ?? null;
    let proBufferBindGroups = null;
    let outputDofPromise = null;
    let reflectionCompilePromise = null;
    let reflectionCompileSkipSpecular = false;
    const optionalJobs = {
      glossy: { promise: null, failure: null },
      indirect: { promise: null, failure: null },
    };
    let glossyRequested = initialGlossy || forceGlossy;
    let indirectRequested = initialIndirect || forceIndirect;
    let specularRequested = initialSpecular || primaryWater || glossyRequested || indirectRequested;
    let reflectionFailure = null;
    const reportedReflectionFailures = new WeakSet();
    let disposePromise = null;
    let coreKickoffRequested = false;
    let cloudAtmospherePromise = null;
    let nextTransmissionObservationTime = 0;

    function needsTransmissionObservation() {
      return lazyPrimaryTransmission && transmissionObserver && !transmissionObserver.busy
        && proPipelines.getTransmissionStatus().state === 'unrequested'
        && performance.now() >= nextTransmissionObservationTime;
    }

    function requestTransmission(reason) {
      if (!disposed) proPipelines.requestTransmission(reason).catch(error => {
        if (!disposed) console.error('Primary transmission preparation failed:', error);
      });
    }
    function abortTransmissionSample() {
      if (!transmissionSampleEncoder) return;
      const sampled = transmissionSampleEncoder;
      transmissionSampleEncoder = null;
      transmissionObserver.abort(sampled).catch(error => {
        if (!disposed) { console.error('Transmission observation retirement failed:', error); requestTransmission('observer-abort'); }
      });
    }
    if (lazyPrimaryTransmission) {
      transmissionObserverJob = proPipelines.prepareTransmissionObserver().then(runtime => {
        if (disposed) return;
        transmissionObserver = window.EngineTransmissionDemandObserver.create({ device, runtime,
          onObservation(needed) {
            if (disposed) return;
            nextTransmissionObservationTime = performance.now() + 100;
            if (needed) requestTransmission('primary-view-demand');
            else proPipelines.observeTransmission(false);
          },
        });
      }).catch(error => {
        if (!disposed) { console.error('Transmission observation unavailable:', error); requestTransmission('observer-error'); }
      });
    }

    function ensureCloudAtmosphere() {
      if (!cooperativeAtmosphere || cloudAtmospherePromise) return;
      cloudAtmospherePromise = proPipelines.whenCorePrepared().then(() => proPipelines.compilePass('atmosphereClouds')).catch(error => {
        if (!disposed) console.error('Cloud atmosphere compile failed:', error);
      });
    }

    function ensureReflectionPasses({ skipGlossy = !glossyRequested, skipIndirect = !indirectRequested, skipSpecular = !specularRequested, retryFailed = false } = {}) {
      if (disposed) return Promise.reject(new Error('Renderer disposed'));
      if ([skipGlossy, skipIndirect, skipSpecular, retryFailed].some(value => typeof value !== 'boolean')) return Promise.reject(new TypeError('Reflection demand must be boolean'));
      if (skipSpecular && (primaryWater || !skipGlossy || !skipIndirect)) return Promise.reject(new Error('Invalid specular bypass consumers'));
      const requested = [!skipGlossy && 'glossy', !skipIndirect && 'indirect'].filter(Boolean);
      if (retryFailed) {
        reflectionFailure = null;
        for (const id of requested) optionalJobs[id].failure = null;
      }
      if (reflectionFailure) return Promise.reject(reflectionFailure.error);
      if (proPipelines.hasReflectionPasses({ skipGlossy, skipIndirect, skipSpecular })) {
        return Promise.resolve();
      }
      // A pending OFF profile cannot satisfy an ON request made during loading.
      if (reflectionCompilePromise && reflectionCompileSkipSpecular && !skipSpecular) {
        return reflectionCompilePromise.then(() => ensureReflectionPasses({ skipGlossy, skipIndirect, skipSpecular, retryFailed }));
      }
      if (!proPipelines.hasReflectionPasses({ skipGlossy: true, skipIndirect: true, skipSpecular }) && !reflectionCompilePromise) {
        reflectionCompileSkipSpecular = skipSpecular;
        reflectionCompilePromise = proPipelines.compileReflectionPasses({ skipGlossy: true, skipIndirect: true, skipSpecular }).catch(error => {
          reflectionFailure = { error };
          throw error;
        }).finally(() => {
          reflectionCompilePromise = null;
        });
      }
      if (!requested.length) return reflectionCompilePromise || Promise.resolve();
      const pending = requested.map(id => {
        const job = optionalJobs[id];
        if (job.failure) return Promise.reject(job.failure.error);
        if (job.promise) return job.promise;
        job.promise = Promise.resolve(reflectionCompilePromise).then(() => {
          if (disposed) throw new Error('Renderer disposed');
          signal?.throwIfAborted();
          return proPipelines.compilePass(id, { quiet: true });
        }).catch(error => {
          if (proPipelines.hasReflectionPasses({ skipGlossy: true, skipIndirect: true })) job.failure = { error };
          throw error;
        }).finally(() => { job.promise = null; });
        return job.promise;
      });
      return pending.length === 1 ? pending[0] : Promise.all(pending);
    }

    function reportReflectionFailure(error) {
      if (disposed || signal?.aborted) return;
      const failures = [reflectionFailure, ...Object.values(optionalJobs).map(job => job.failure)].filter(Boolean);
      if (!failures.length) console.error('Pro Render reflection passes compile failed:', error);
      for (const failure of failures) {
        if (reportedReflectionFailures.has(failure)) continue;
        reportedReflectionFailures.add(failure);
        console.error('Pro Render reflection passes compile failed:', failure.error);
      }
    }

    function needsOutputDof(frame) {
      return (frame.dofMode > 0.5) && (frame.aperture > 0.0001);
    }

    function ensureOutputDofPipeline() {
      if (disposed) return Promise.reject(new Error('Renderer disposed'));
      if (proPipelines.hasOutputDof()) {
        return Promise.resolve();
      }
      if (!outputDofPromise) {
        outputDofPromise = proPipelines.ensureOutputDof().catch((error) => {
          outputDofPromise = null;
          throw error;
        });
      }
      return outputDofPromise;
    }
    const postPipelines = await createWebGPUPostPipelines(device, {
      sceneFormat,
      canvasFormat: format,
      onStage,
      pipelineCache: lease?.pipelineCache ?? null,
      assertOpen: () => { signal?.throwIfAborted(); if (disposed) throw Error('Post renderer disposed'); },
    });
    const {
      postBindGroupLayout,
      postPipeline,
      tileBindGroupLayout,
      tileMaxPipeline,
      tileNeighborPipeline,
      blitBindGroupLayout,
      blitPipeline,
      requestUpscalePipeline,
      blitSampler,
    } = postPipelines;

    targets = createWebGPUFrameTargets({
      primaryReadback: primaryHitDiagnostics,
      device,
      context,
      canvas,
      sceneFormat,
      postBindGroupLayout,
      tileBindGroupLayout,
      blitBindGroupLayout,
      blitSampler,
      postUniformBuffers,
      blitUniformBuffer,
    });

    const characterPass = window.EngineCharacterPass
      ? await window.EngineCharacterPass.createWebGPUPass(device, sceneFormat, {mappedUploads: characterMappedUploads, proOnly: true})
      : null;
    if (characterPass?.setTextureViews) {
      characterPass.setTextureViews({
        color: sceneTextures.characterColorView,
        normal: sceneTextures.characterNormalView,
        metallic: sceneTextures.characterMetallicView,
        roughness: sceneTextures.characterRoughnessView,
      });
    }
    checkOpen();

    let frame = null;
    let stochasticSampleTick = 0;
    let primaryFrame = null, primaryViews = null, primaryFrameSerial = 0;
    let lastAerialSelection = null;
    const aerialSelectionByView = [];
    if (primaryHitDiagnostics) {
      primaryReadback = window.EngineWebGPUPrimaryReadback.create({ device, targets,
        getFrame: () => primaryFrame, isClosed: () => disposed || !!signal?.aborted });
    }
    let encoder = null;
    // Same beginFrame boundary only; overwritten each frame. Not GPU completion.
    let qaRocketFrameBoundary = null;
    // One-shot arm from presenter; default off. Cleared at beginFrame start.
    let qaRocketFrameReceiptArmed = false;
    let refitPublication = null;
    let refitPending = false;
    let refitEnabled = wantCharacterGpuRefit;
    let refitFailure = null;
    if (wantCharacterGpuRefit) {
      const factories = window.EngineCharacterShadowGpu;
      try {
        if (!factories || !window.EngineCharacterShadowRefitShaders) throw new Error('Character GPU refit modules unavailable');
        await onStage('Character shadow GPU refit', async () => {
          refitPass = await factories.createRefitPass(device, { source: window.EngineCharacterShadowRefitShaders.source });
          checkOpen();
          frameAdmission = await factories.createAdmissionPass(device, { bufferStatus: true });
          emptyStatus = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE });
          refitStatusMonitor = factories.createStatusMonitor(device, { onFailure(error) {
            if (disposed || refitFailure !== null) return;
            refitEnabled = false;
            refitFailure = String(error?.message ?? error);
            console.warn('Character GPU status rejected; using full-mesh CPU shadows:', refitFailure);
            onCharacterShadowFallback?.();
          } });
        });
      } catch (error) {
        // Only optional character preparation falls back; cancellation and cleanup
        // failures still reject construction and retire the renderer's device.
        await refitPass?.dispose();
        await frameAdmission?.dispose();
        await refitStatusMonitor?.dispose();
        emptyStatus?.destroy();
        refitPass = frameAdmission = emptyStatus = refitStatusMonitor = null;
        checkOpen();
        refitEnabled = false;
        refitFailure = String(error?.message ?? error);
        console.warn('Character GPU refit unavailable; using full-mesh CPU shadows:', refitFailure);
      }
    }

    function mutableRigidResources(){
      checkOpen();if(encoder)throw Error('Rigid upload requires idle renderer');
    }
    function finishPendingView(){
      if(!encoder||!frame?.proCharacterOutput)return false;
      const {viewSlot,outputPassId,viewWidth,viewHeight,sunLensBindGroup}=frame.proCharacterOutput;
      targets.dispatchProRender(encoder,proPipelines,proSceneBindGroups[viewSlot],proBufferBindGroups,
        {outputPassId,outputOnly:true,viewWidth,viewHeight,sunLensBindGroup});
      frame.proCharacterOutput=null;return true;
    }
    // Mandatory presentation and character setup must enter the compiler before
    // background reflection jobs can compete for the same driver queue.
    ensureReflectionPasses().catch(reportReflectionFailure);
    return {
      backend: 'webgpu',
      getSceneLuminance() { return proPipelines.isCoreReady() ? exposureMeter?.getSnapshot() ?? null : null; },
      uploadGlobalRelief(packet) {
        mutableRigidResources();
        if (proPipelines.reliefSourceCapability === 'regional-v1') {
          window.EngineReliefSourceCapability.assertRegionalReliefPacket(packet);
        } else if (proPipelines.reliefSourceCapability === 'overview-v1') {
          window.EngineReliefSourceCapability.assertOverviewReliefPacket(packet);
        } else if (proPipelines.reliefSourceCapability === 'single-point-v3') {
          window.EngineReliefSourceCapability.assertSinglePointReliefPacket(packet);
        } else if (proPipelines.reliefSourceCapability === 'point-pair-v3-v4') {
          window.EngineReliefSourceCapability.assertPointPairReliefPacket(packet);
        }
        sceneBuffers.uploadGlobalRelief(packet);
        proPipelines.markReliefPublication?.();
      },
      prepareGlobalRelief(packet, { signal: preparationSignal } = {}) {
        mutableRigidResources();
        preparationSignal?.throwIfAborted();
        const makeTransaction = (owned, sourceTransaction = null, deferred = false) => {
          let transaction = null, previous = null, candidate = null, closed = false, committed = false;
          const check = () => {
            mutableRigidResources();
            if (disposed || closed) throw Error('Global relief transaction closed');
          };
          const allocate = () => {
            transaction = sceneBuffers.prepareGlobalRelief(owned); previous = proSceneBindGroups;
            try { candidate = uniformBuffers.map(buffer => proPipelines.createSceneBindGroup(buffer, transaction.buffer)); }
            catch (error) { transaction.dispose(); transaction = null; throw error; }
          };
          if (!deferred) allocate();
          return Object.freeze({
            isReady() {
              checkOpen(); if (disposed || closed) throw Error('Global relief transaction closed');
              return sourceTransaction?.isReady() ?? true;
            },
            async whenReady() {
              checkOpen(); if (disposed || closed) throw Error('Global relief transaction closed');
              await sourceTransaction?.whenReady();
              checkOpen(); if (disposed || closed) throw Error('Global relief transaction closed');
            },
            commit() {
              check();
              preparationSignal?.throwIfAborted();
              if (sourceTransaction && !sourceTransaction.isReady()) throw Error('Global relief shader preparation pending');
              if (!sourceTransaction && proPipelines.reliefSourceCapability !== 'full'
                  && window.EngineReliefSourceCapability.selectReliefSourceCapability(owned, {pointPair: reliefSourcePolicy === 'point-pair', adaptive: reliefSourcePolicy === 'adaptive'}) !== proPipelines.reliefSourceCapability) {
                throw Error('Stale global relief source capability');
              }
              if (!transaction) allocate();
              try {
                sourceTransaction?.commit(); transaction.commit(); proSceneBindGroups = candidate; committed = true;
                proPipelines.markReliefPublication?.();
              } catch (error) {
                const errors = [error];
                try { sourceTransaction?.rollback(); } catch (failure) { errors.push(failure); }
                try { transaction.rollback(); proSceneBindGroups = previous; } catch (failure) { errors.push(failure); }
                if (errors.length > 1) throw new AggregateError(errors, 'Global relief cohort commit rollback failed');
                throw error;
              }
            },
            rollback() {
              check(); sourceTransaction?.rollback(); transaction?.rollback();
              if (transaction) proSceneBindGroups = previous;
              if (committed) proPipelines.markReliefPublication?.(); committed = false;
            },
            dispose() {
              if (closed) return; closed = true;
              try { transaction?.dispose(); } finally { sourceTransaction?.dispose(); }
            },
          });
        };
        if (proPipelines.reliefSourceCapability === 'full') return makeTransaction(packet);
        if (!(packet instanceof Float32Array)) throw TypeError('Global relief packet');
        const owned = packet.slice();
        sceneBuffers.validateGlobalReliefPacket(owned);
        const capability = window.EngineReliefSourceCapability.selectReliefSourceCapability(owned, {pointPair: reliefSourcePolicy === 'point-pair', adaptive: reliefSourcePolicy === 'adaptive'});
        if (capability === proPipelines.reliefSourceCapability) {
          return makeTransaction(owned, null, true);
        }
        return proPipelines.prepareReliefSourceCapability(capability, { signal: preparationSignal }).then(sourceTransaction => {
          try { checkOpen(); if (disposed) throw Error('Renderer disposed'); }
          catch (error) { sourceTransaction.dispose(); throw error; }
          return makeTransaction(owned, sourceTransaction, true);
        });
      },
      needsReliefRealFrame() { return proPipelines.needsReliefRealFrame?.() ?? false; },
      getReliefSourceStatus() { return proPipelines.getReliefSourceStatus?.() ?? null; },
      // Opt-in QA: presenter arms once before beginFrame; default remains off.
      armQaRocketFrameReceipt() { qaRocketFrameReceiptArmed = true; },
      // Last armed beginFrame boundary for the in-flight presentFrame.
      // Captures publish/consume results from that call; do not treat as GPU done.
      takeQaRocketFrameBoundaryReceipt() {
        const receipt = qaRocketFrameBoundary;
        qaRocketFrameBoundary = null;
        return receipt;
      },
      getDirectLocalMethod3Status() { return proPipelines.getDirectLocalMethod3Status?.() ?? null; },
      getDirectLocalMethod3EffectiveUploadMethod() {
        return proPipelines.getDirectLocalMethod3EffectiveUploadMethod?.() ?? null;
      },
      consumeDirectLocalMethod3TransitionLog() {
        return proPipelines.consumeDirectLocalMethod3TransitionLog?.() ?? null;
      },
      setInitialAuthoredDirectLocalMethod(method) {
        return proPipelines.setInitialAuthoredDirectLocalMethod?.(method) ?? null;
      },
      getActivePipelinePreparationStatus() {
        return proPipelines.getActivePipelinePreparationStatus?.() ?? null;
      },
      get characterGpuRefit() { return !!refitPass && refitEnabled; },
      prepareAerialField() { mutableRigidResources(); return proPipelines.prepareAerialField(); },
      getAerialFieldStatus() { return Object.freeze({ selection: lastAerialSelection, automatic: adaptiveAerialOwner.getStatus() }); },
      setAdaptiveAerialFieldEnabled(enabled) { mutableRigidResources(); adaptiveAerialOwner.setRequested(enabled); },
      retryAdaptiveAerialField() { mutableRigidResources(); return adaptiveAerialOwner.retry(); },
      needsAerialRealFrame() { return adaptiveAerialOwner.needsRealFrame(); },
      requestAerialFieldComparison() {
        if (disposed || encoder) return Promise.reject(Error('Aerial comparison requires an open idle renderer'));
        if (!proPipelines.isCoreReady() || !proPipelines.getAerialFieldComparisonRuntime()
            || frame?.cloudLayer?.enabled || !(frame?.enableAtmosphere >= 0.5)) {
          return Promise.reject(Error('Aerial comparison requires prepared clear dry-world atmosphere'));
        }
        return targets.requestAerialComparison();
      },
      getAerialFieldComparisonStatus() { return targets.getAerialComparisonStatus(); },
      setAerialFieldEnabled(enabled) {
        mutableRigidResources();
        const automatic = adaptiveAerialOwner.getStatus();
        if (automatic.requested || automatic.active || adaptiveAerialOwner.needsRealFrame()) {
          throw Error('Finish disabling adaptive atmosphere before manual selection');
        }
        if (proPipelines.setAerialFieldEnabled(enabled)) exposureMeter?.invalidate();
      },
      waitForGpu() { return device.queue.onSubmittedWorkDone(); },
      get characterGpuRefitFailure() { return refitFailure; },
      getCharacterShadowStatus() { return refitStatusMonitor?.getSnapshot() ?? null; },
      setCharacterGpuRefitEnabled(enabled) {
        if (disposed || encoder || !refitPass || refitFailure !== null || typeof enabled !== 'boolean') throw new Error('Character refit mode requires idle prepared RHI');
        refitEnabled = enabled;
      },
      ensureReflectionPasses,
      getCoreCompilationStatus() { return proPipelines.getCoreStatus(); },
      getTransmissionCompilationStatus() { return proPipelines.getTransmissionStatus(); },
      getTransmissionObservationStatus() { return transmissionObserver?.getStatus() ?? null; },
      needsTransmissionRealFrame() { return proPipelines.needsTransmissionRealFrame() || Boolean(needsTransmissionObservation()); },
      retryTransmissionPreparation() { return proPipelines.retryTransmission(); },
      setPrimaryGlassDemandEnabled(enabled) { proPipelines.setPrimaryGlassDemandEnabled(enabled); },
      getReflectionCompilationStatus() {
        const state = (failure, pending, ready) => failure ? 'error' : ready ? 'ready' : pending ? 'compiling' : 'idle';
        return Object.freeze({
          atmosphereReady: Boolean(proPipelines.pipelines.atmosphere),
          clouds: proPipelines.getCloudTransportStatus?.() ?? null,
          base: state(reflectionFailure, reflectionCompilePromise, proPipelines.hasReflectionPasses({ skipGlossy: true, skipIndirect: true, skipSpecular: !specularRequested })),
          glossy: state(optionalJobs.glossy.failure, optionalJobs.glossy.promise, proPipelines.hasGlossyPass()),
          indirect: state(optionalJobs.indirect.failure, optionalJobs.indirect.promise, proPipelines.hasIndirectPass()),
          baseError: reflectionFailure ? String(reflectionFailure.error?.message ?? reflectionFailure.error) : null,
          glossyError: optionalJobs.glossy.failure ? String(optionalJobs.glossy.failure.error?.message ?? optionalJobs.glossy.failure.error) : null,
          indirectError: optionalJobs.indirect.failure ? String(optionalJobs.indirect.failure.error?.message ?? optionalJobs.indirect.failure.error) : null,
        });
      },
      ensureOutputDofPipeline,
      dispose() {
        if (disposePromise) return disposePromise;
        disposed = true;
        localFogPass?.discard(encoder);staticSunPass?.discard(encoder);staticSunSnapshot=null;
        grassPass?.discard(encoder);
        lease?.onDeviceLost(null);
        rigidLifetime.abort();
        abortTransmissionSample();
        const transmissionStopped = transmissionObserver?.close();
        characterPass?.abort?.(encoder);
        characterPass?.dispose?.();
        sunLensOwner?.dispose();
        if (refitPending) { refitPass.abort(encoder); refitStatusMonitor?.abort(encoder); refitPending = false; refitPublication = null; }
        encoder = null;
        const compilationStopped = proPipelines.stopCompilation();
        const upscaleStopped = postPipelines.stopUpscaleCompilation();
        const primaryStopped = primaryReadback?.close();
        const aerialComparisonStopped = targets.closeAerialComparison?.();
        const adaptiveAerialStopped = adaptiveAerialOwner?.close();
        disposePromise = (async () => {
          let cleaned = false;
          // Pipeline compilation cannot be cancelled by the WebGPU API. Keep its
          // device alive until every already-started compiler promise settles.
          await Promise.allSettled([reflectionCompilePromise, ...Object.values(optionalJobs).map(job => job.promise), outputDofPromise, compilationStopped, upscaleStopped, primaryStopped, aerialComparisonStopped, adaptiveAerialStopped, transmissionStopped, transmissionObserverJob, rigidPreparation,rocketPlumePreparation,localFogPreparation,staticSunPreparation,grassPreparation,...rigidUploads]);
          await device.queue.onSubmittedWorkDone().catch(()=>{});
          await exposureMeter?.dispose();
          await staticSunPass?.dispose();
          rigidPass?.dispose();rocketPlumePass?.dispose();
          await localFogPass?.dispose();
          await grassPass?.dispose();grassCover?.dispose();
          for(const texture of rigidTextures)texture.destroy();rigidTextures.clear();
          // Borrowed scene buffers stay alive until submitted refit/admission work retires.
          await refitPass?.dispose();
          await refitStatusMonitor?.dispose();
          await frameAdmission?.dispose();
          // Failed borrowed-resource retirement keeps the lease for explicit retry.
          try {
          if (gpuTimer) {
            gpuTimer.dispose();
            gpuTimer = null;
          }
          for (const buffer of uniformBuffers) buffer.destroy();
          for (const buffer of postUniformBuffers) buffer.destroy();
          blitUniformBuffer.destroy();
          try { await sceneBuffers.dispose(); }
          finally {
            sceneTextures.dispose();
            targets.dispose();
            emptyStatus?.destroy();
          }
          cleaned = true;
          } finally {
            let surfaceClosed = false;
            try { context.unconfigure(); surfaceClosed = true; }
            finally {
              if (lease) await lease.release({ discard: !cleaned || !surfaceClosed });
              else device.destroy();
            }
          }
        })();
        const attempt = disposePromise;
        attempt.catch(() => { if (disposePromise === attempt) disposePromise = null; });
        return disposePromise;
      },
      /**
       * Immutable GPU timing capability snapshot for diagnostics.
       * Does not expose query sets, encoders, or other renderer internals.
       */
      getFrameGpuTimingStatus() {
        return Object.freeze({
          requested: wantGpuTiming,
          available: !!gpuTimer && !gpuTimer.disposed,
          reason: gpuTimer ? null : gpuTimingReason,
        });
      },
      getEncodedViewUniforms() {
        if (disposed || !(uniformData[0] > 0 && uniformData[1] > 0)) return null;
        // An explicit diagnostic read only: no per-frame capture or GPU readback.
        // Integer bit patterns retain NaNs and signed zero in a JSON report.
        return { format: 'cpu-f32-u32/v1', scope: 'last view CPU staging, not GPU completion',
          wordCount: uniformData.length,
          words: Array.from(new Uint32Array(uniformData.buffer, uniformData.byteOffset, uniformData.length)) };
      },
      getPrimaryHitSnapshot() {
        if (disposed || encoder) return Promise.reject(Error('Primary snapshot requires an open idle renderer'));
        if (!primaryReadback) return Promise.reject(Error('Primary hit diagnostics are disabled'));
        return primaryReadback.request();
      },
      resize(canvasWidth, canvasHeight, renderWidth, renderHeight) {
        context.configure({ device, format, alphaMode: 'opaque' });
        targets.ensurePostTextures(renderWidth || canvasWidth || canvas.width, renderHeight || canvasHeight || canvas.height);
        proBufferBindGroups = proPipelines.createProBufferBindGroups(targets.getProBufferViews());
      },
      updateSurfaceImagery(sample) {
        if(disposed)throw Error('Renderer disposed');
        return sceneTextures.updateSurfaceImagery(sample);
      },
      setScene(scene) {
        if (disposed || !encoder) throw new Error('Character scene requires active RHI frame');
        if (!lineLighting && (scene.lineLightCount ?? 0) !== 0) {
          throw new Error('Scene topology requires line lighting; recreate the renderer with that capability');
        }
        if (frame) frame.characterShadow = scene.characterShadow || null;
        const input = scene.characterShadowGpu;
        if (input && (!refitPass || !refitEnabled || scene.characterShadowBvh)) throw new Error('Conflicting character shadow producer');
        if (scene.characterShadowBvh && refitPass && refitFailure === null) refitPass.invalidateOutput(sceneBuffers.getCharacterShadowRefitOutput().outputBuffer);
        let gpuPlan = null;
        if (input) {
          const snapshot = { ...input, ...sceneBuffers.getCharacterShadowRefitOutput() };
          refitPending = true;
          try {
            refitPublication = refitPass.encode(encoder, snapshot);
            refitPass.observeStatus(encoder, refitPublication, refitStatusMonitor);
          }
          catch (error) {
            try { refitPass.abort(encoder); } catch { /* Preserve original encode failure. */ }
            refitStatusMonitor?.abort(encoder);
            refitPending = false;
            refitPublication = null;
            refitEnabled = false;
            refitFailure = String(error?.message ?? error);
            // Nothing from this encoder has been submitted. Keep the last display
            // and history; the next host packet rebuilds the exact CPU BVH.
            gpuTimer?.cancelActive();
            characterPass?.abort?.(encoder);
            abortTransmissionSample();
            encoder = null;
            frame = null;
            const retry = new Error('Character GPU refit failed; retry next frame with CPU shadows', { cause: error });
            retry.code = 'AIR_CHARACTER_REFIT_RETRY_CPU';
            throw retry;
          }
          gpuPlan = snapshot.plan;
        }
        sceneBuffers.setScene(frame, scene, gpuPlan);
      },
      canStageCharacterFrame() {
        return !uploadAdmissionEnabled || characterPass?.canStageFrame?.() !== false;
      },
      get characterUploadAdmissionEnabled() { return uploadAdmissionEnabled; },
      setCharacterUploadAdmissionEnabled(enabled) {
        if (typeof enabled !== 'boolean' || (enabled && !characterMappedUploads)) throw new TypeError('Upload admission requires mapped uploads and a boolean');
        uploadAdmissionEnabled = enabled;
      },
      beginFrame(nextFrame) {
        if (disposed || encoder) throw new Error('RHI disposed or previous frame unfinished');
        if (!primaryWater && nextFrame.waterBodies?.length) {
          throw new Error('Scene topology requires primary water; recreate the renderer with that capability');
        }
        if (!cloudTransport && !lazyCloudTransport && nextFrame.cloudLayer?.enabled) {
          throw new Error('Scene requires cloud transport; recreate the renderer with that capability');
        }
        if (nextFrame.orbitalGeometry !== undefined && typeof nextFrame.orbitalGeometry !== 'boolean') {
          throw new TypeError('Frame orbitalGeometry must be boolean');
        }
        if (!orbitalGeometry && nextFrame.orbitalGeometry !== false) {
          throw new Error('Scene topology requires an explicit absent orbital geometry declaration');
        }
        if (!primaryTransmission && ((orbitalGeometry && (nextFrame.gravityBodyRadius ?? 6371000) > 0.5) || nextFrame.waterBodies?.length)) {
          throw new Error('Scene topology requires primary transmission; recreate the renderer with that capability');
        }
        if (!worldGeometry && nextFrame.gravityBodyRadius !== 0) {
          throw new Error('Scene topology requires world geometry; recreate the renderer with that capability');
        }
        frame = nextFrame;
        qaRocketFrameBoundary = null;
        // Consume one-shot arm before any diagnostics status read/allocation.
        const qaRocketFrameReceipt = qaRocketFrameReceiptArmed === true;
        qaRocketFrameReceiptArmed = false;
        // Frame-boundary Direct method3 publication: keep-playing overrides the
        // uploaded FrameUBO method for every view when the specialized bank stays
        // coherent. Progressive preview renders without Direct, so pending Direct
        // must not convert the first preview into a hold. Canonical frames hold
        // only when no safe Direct bank exists. Existing framegen skip
        // (requested skipSceneRender) never publishes here.
        const requestedSkipSceneRender = frame.skipSceneRender === true;
        // typeof keeps extracted beginFrame hosts default-off when the binding is
        // absent; production create() always passes an explicit boolean.
        const method3OptIn = typeof rocketDirectMethod3 === 'boolean' ? rocketDirectMethod3 : false;
        let method3Status = null;
        if (method3OptIn && !requestedSkipSceneRender) {
          const requestedMethod = frame.shadowMethod;
          frame.requestedShadowMethod = requestedMethod;
          method3Status = proPipelines.publishDirectLocalShadowMethod?.(requestedMethod) ?? null;
          if (method3Status && method3Status.drawAllowed === true
              && method3Status.effectiveMethod != null
              && Number.isFinite(method3Status.effectiveMethod)) {
            // Same effective method for mono/stereo/compare while specialized.
            frame.shadowMethod = method3Status.effectiveMethod;
            if (method3Status.keepPlaying === true) frame.keepPlayingDirectMethod3 = true;
          } else if (method3Status && method3Status.drawAllowed !== true
              && proPipelines.isCoreReady()) {
            // Canonical Direct path is live; hold rather than draw a wrong method.
            frame.skipSceneRender = true;
            frame.primaryViewCount = 0;
          }
        }
        if (adaptiveAerialOwner.beginFrame(!frame.skipSceneRender)) {
          frame.frameAlpha = 1; frame.resetMotionBlur = true; exposureMeter?.invalidate();
        }
        abortTransmissionSample();
        // Relief history resets only on a real packet. Intentional holds/framegen
        // leave the pending mark for the next real frame; do not probe with false.
        let reliefConsumed = false;
        if (!frame.skipSceneRender && proPipelines.consumeReliefPublication?.(true)) {
          reliefConsumed = true;
          frame.frameAlpha = 1; frame.resetMotionBlur = true;
          exposureMeter?.invalidate();
        }
        if (lazyPrimaryTransmission && proPipelines.publishTransmission(!frame.skipSceneRender)) {
          frame.frameAlpha = 1;
          frame.resetMotionBlur = true;
          exposureMeter?.invalidate();
        }
        // First canonical frame must not publish while Method3 still lacks a safe
        // Direct bank; stay on real preview until drawAllowed.
        const method3BlocksCanonical = method3OptIn
          && !requestedSkipSceneRender
          && method3Status
          && method3Status.drawAllowed !== true;
        if (!frame.skipSceneRender && !method3BlocksCanonical && proPipelines.publishCore()) {
          frame.frameAlpha = 1;
          frame.resetMotionBlur = true;
          frame.skipSceneRender = false;
        }
        if (!proPipelines.isCoreReady()) {
          if (frame.skipSceneRender) throw Error('Progressive core requires a real scene packet');
          // Preview is never an interpolation/history source for canonical output.
          frame.frameAlpha = 1;
          frame.resetMotionBlur = true;
        }
        if (primaryHitDiagnostics) primaryViews = [];
        if (lazyCloudTransport) {
          proPipelines.setCloudTransportDemand(frame.cloudLayer?.enabled === true);
          if (!frame.skipSceneRender && proPipelines.publishCloudTransport()) {
            frame.frameAlpha = 1;
            frame.resetMotionBlur = true;
          }
          if (!proPipelines.cloudTransport && frame.cloudLayer?.enabled === true) {
            // The game retains its requested object. Only this frame packet is
            // effective-OFF until every view can use the prepared full graph.
            frame.cloudLayer = { ...frame.cloudLayer, enabled: false };
          }
        }
        if (frame.cloudLayer?.enabled === true) ensureCloudAtmosphere();
        refitPublication = null;
        frame.sphereCount = 0;
        frame.boxCount = 0;
        frame.proCharacterOutput = null;
        frame.characterComposed = false;
        frame.rigidComposed = false;
        overlayViews = [];
        const rawEncoder = device.createCommandEncoder();
        encoder = gpuTimer ? gpuTimer.wrapEncoder(rawEncoder) : rawEncoder;
        // Bookend begin: timestamps span scene/character/post/blit on this encoder.
        gpuTimer?.beginEncoder(encoder);
        // One serial for all real-frame views, including stereo and comparison.
        if (!frame.skipSceneRender) stochasticSampleTick = nextStochasticSampleTick(stochasticSampleTick);
        frame.stochasticSampleTick = stochasticSampleTick;
        targets.beginFrame(frame);
        if (!frame.skipSceneRender && needsTransmissionObservation()) {
          try {
            transmissionObserver.beginSample(encoder, frame.primaryViewCount);
            transmissionSampleEncoder = encoder;
          } catch (error) { console.error('Transmission observation start failed:', error); requestTransmission('observer-start'); }
        }
        characterPass?.beginFrame?.({mappedUploadAllowed: frame.characterMappedUploadAllowed === true});
        rigidPass?.beginFrame();rocketPlumePass?.beginFrame();localFogPass?.beginFrame();
        grassPass?.setEnabled(frame.enableForestGrass!==false&&frame.enableForestGrass!==0);
        grassCover?.setEnabled(frame.enableForestGrass!==false&&frame.enableForestGrass!==0);
        grassPass?.beginFrame();grassCover?.beginFrame();
        staticSunPass?.beginFrame();staticSunSnapshot=null;
        // Freeze Direct publish + consumed relief from THIS beginFrame only when
        // armed. Do not re-query getDirectLocalMethod3Status after an unrelated commit.
        if (qaRocketFrameReceipt) {
          qaRocketFrameBoundary = captureQaRocketFrameBoundaryIfEnabled(true, {
            getReliefSourceStatus: () => proPipelines.getReliefSourceStatus?.() ?? null,
            getTransmissionStatus: () => proPipelines.getTransmissionStatus?.() ?? null,
            getCoreStatus: () => proPipelines.getCoreStatus?.() ?? null,
            isCoreReady: () => proPipelines.isCoreReady?.() === true,
            getTransmissionObservation: () => transmissionObserver?.getStatus?.() ?? null,
            getReflectionCompilationStatus: () => this.getReflectionCompilationStatus?.() ?? null,
            reliefConsumed,
            method3Status,
            frame,
          });
        }
      },
      drawView(view) {
        if(frame?.proCharacterOutput)throw Error('Previous view was not finished');
        frame.rigidComposed=false;
        // Specialized Direct publication pins one effective method for every
        // stereo/compare view so FrameUBO never mixes with the specialized bank.
        if (rocketDirectMethod3) {
          const pinned = proPipelines.getDirectLocalMethod3EffectiveUploadMethod?.();
          if (pinned != null && Number.isFinite(pinned)) {
            if (frame.requestedShadowMethod === undefined) {
              frame.requestedShadowMethod = frame.shadowMethod;
            }
            frame.shadowMethod = pinned;
          }
        }
        // Match the f32 uniform comparisons, including conservative NaN behavior.
        glossyRequested = window.EngineReflectionDemand.needsGlossy(frame, { forceGlossy });
        indirectRequested = forceIndirect || window.EngineReflectionDemand.needsIndirect(frame);
        specularRequested = glossyRequested || indirectRequested || window.EngineReflectionDemand.needsSpecular(frame, { primaryWater, forceGlossy, forceIndirect });
        const viewSlot = targets.nextViewSlot(uniformBuffers.length);
        overlayViews.push({
          edgeAA: frame.enableAA > 0.5,
          x: view.x || 0,
          y: view.y || 0,
          width: view.width || targets.state.targetWidth,
          height: view.height || targets.state.targetHeight,
        });
        writeWebGPUUniforms({
          device,
          viewCameraBasis,
          uniformData,
          frame,
          // Compare-side packet restoration must not replace the RHI serial.
          stochasticSampleTick,
          view,
          buffer: uniformBuffers[viewSlot],
          terrainTileUniform: sceneTextures.terrainTileUniform,
        });

        const viewWidth = Math.max(1, view.width ?? view.resolutionWidth ?? targets.state.targetWidth);
        const viewHeight = Math.max(1, view.height ?? view.resolutionHeight ?? targets.state.targetHeight);
        {
          if (!proBufferBindGroups) {
            proBufferBindGroups = proPipelines.createProBufferBindGroups(targets.getProBufferViews());
          }
          if (!reflectionFailure && (!proPipelines.hasReflectionPasses({ skipGlossy: true, skipIndirect: true, skipSpecular: !specularRequested })
            || (glossyRequested && !proPipelines.hasGlossyPass() && !optionalJobs.glossy.failure)
            || (indirectRequested && !proPipelines.hasIndirectPass() && !optionalJobs.indirect.failure))) {
            ensureReflectionPasses().catch(reportReflectionFailure);
          }
          let outputPassId = 'output';
          if (needsOutputDof(frame)) {
            if (proPipelines.hasOutputDof()) {
              outputPassId = 'outputDof';
            } else {
              ensureOutputDofPipeline().catch((error) => {
                console.error('Pro Render outputDof compile failed:', error);
              });
            }
          }
          let bodyCoverage = 0, coverage = null;
          const aerialView = { cameraHeight: view.cameraHeight, atmosphereThickness: frame.atmosphereThickness,
            atmosphereEnabled: frame.enableAtmosphere >= 0.5, cloudsEnabled: frame.cloudLayer?.enabled === true,
            waterEnabled: primaryWater, worldRadius: frame.gravityBodyRadius ?? 6371000 };
          const automaticAerial = adaptiveAerialOwner.getStatus().requested;
          const monoAerial = viewWidth === targets.state.targetWidth && viewHeight === targets.state.targetHeight
            && Math.trunc(Math.fround(view.eyeOffsetX)) === 0;
          const wantsAerial = proPipelines.aerialFieldEnabled || automaticAerial;
          if (wantsAerial
              && (!automaticAerial || monoAerial)
              && window.EngineAerialFieldPolicy.chooseAerialField({ ...aerialView, enabled: true, prepared: true, bodyCoverage: 1 })) {
            coverage = window.EngineAerialFieldPolicy.estimateBodyCoverage({
              camera: view.camPos, center: view.bodyCenter, radius: frame.gravityBodyRadius ?? 6371000,
              forward: { x: uniformData[72], y: uniformData[73], z: uniformData[74] },
              right: { x: uniformData[76], y: uniformData[77], z: uniformData[78] },
              up: { x: uniformData[80], y: uniformData[81], z: uniformData[82] },
              fov: frame.fov, width: viewWidth, height: viewHeight,
              // Enclose every AA phase, including the unjittered first frame.
              coverageSampleIndex: 1,
            });
            bodyCoverage = coverage.fraction;
          }
          adaptiveAerialOwner.observeEligibleView(wantsAerial && monoAerial && worldGeometry && !cooperativeAtmosphere
            && proPipelines.canUseAerialFieldSource()
            && window.EngineAerialFieldPolicy.chooseAerialField({ ...aerialView, enabled: true, prepared: true, bodyCoverage }));
          const proDispatch = {
            sunLensBindGroup:sunLensOwner?.prepare(viewSlot,{view,frame,volume:staticSunCaster?.volume??null}),
            clouds: frame.cloudLayer?.enabled === true,
            aerialFieldView: { ...aerialView, bodyCoverage },
            // A rigid-only late layer does not need the actor's SSR snapshot.
            deferOutput: !!frame.rasterRigidPending && !frame.rasterCharacterPending,
            // The preliminary image supplies reflections/depth; optics run after the mesh.
            outputPassId: frame.rasterCharacterPending || frame.rasterRigidPending ? 'output' : outputPassId,
            viewWidth,
            viewHeight,
            viewOffsetX: Math.trunc(Math.fround(view.eyeOffsetX)),
            skipGlossy: !glossyRequested || !proPipelines.hasGlossyPass(),
            skipIndirect: !indirectRequested || !proPipelines.hasIndirectPass(),
            skipSpecular: !specularRequested,
            afterPrimaryTrace: transmissionSampleEncoder === encoder ? dimensions => {
              try { transmissionObserver.encodeView({ slot: viewSlot, ...dimensions, waterEnabled: primaryWater }); }
              catch (error) { console.error('Transmission observation encode failed:', error); requestTransmission('observer-encode'); }
            } : undefined,
          };
          if (wantsAerial || lastAerialSelection?.requested) {
            const active = Boolean(proPipelines.getAerialFieldRuntime(proDispatch.aerialFieldView));
            const previous = aerialSelectionByView[viewSlot];
            if (previous !== active && (previous !== undefined || active)) {
              frame.frameAlpha = 1; frame.resetMotionBlur = true; uniformData[23] = 1;
              device.queue.writeBuffer(uniformBuffers[viewSlot], 0, uniformData);
              exposureMeter?.invalidate();
            }
            aerialSelectionByView[viewSlot] = active;
            lastAerialSelection = Object.freeze({ requested: proPipelines.aerialFieldEnabled,
              active, coverage, viewSlot, cameraHeight: view.cameraHeight });
          }
          targets.dispatchProRender(
            encoder,
            proPipelines,
            proSceneBindGroups[viewSlot],
            proBufferBindGroups,
            proDispatch,
          );
          if (primaryHitDiagnostics) primaryViews.push({ x: proDispatch.viewOffsetX, y: 0, width: viewWidth, height: viewHeight });
          frame.proCharacterOutput = frame.rasterCharacterPending || frame.rasterRigidPending
            ? { viewSlot, outputPassId, viewWidth, viewHeight, sunLensBindGroup:proDispatch.sunLensBindGroup } : null;
          targets.markViewDrawn();
          return;
        }

      },
      async prepareRocketPlume(){
        mutableRigidResources();
        if(!rocketPlumePreparation)rocketPlumePreparation=onStage('Rocket plume',
          ()=>window.EngineRocketPlume.create(device,{metricDepth:true,allowMultipleViewsPerEncoder:true,litSmoke:true}));
        const created=await rocketPlumePreparation;
        if(disposed){created.dispose();throw Error('Rocket plume closed during creation');}
        rocketPlumePass=created;
      },
      async prepareLocalFog(){
        mutableRigidResources();
        if(!localFogPreparation)localFogPreparation=onStage('Local fog',async()=>{
          const fog=await window.EngineLocalFog.create(device,{staticSunShadows,cascadedSunShadows,preparedView:true});let atmosphere=null;
          try{
            if(staticSunShadows)atmosphere=await onStage('Raster atmosphere',()=>window.EngineLateRasterAtmosphere.create(device,{root:window,maxSpheres}));
            return {...fog,atmosphere,async dispose(){await fog.dispose();atmosphere?.dispose();}};
          }catch(error){await fog.dispose();atmosphere?.dispose();throw error;}
        });
        const created=await localFogPreparation;
        if(disposed){await created.dispose();throw Error('Local fog closed during preparation');}
        localFogPass=created;
      },
      drawLocalFog(volume,view,viewport){
        if(!localFogPass||!encoder||!frame?.proCharacterOutput||frame.skipSceneRender)throw Error('Local fog requires unfinished real view');
        if(localFogPass.atmosphere&&frame.rigidComposed&&frame.enableAtmosphere>0.5){
          targets.copyLateRasterAtmosphereInput(encoder,viewport);
          const record=frame.proCharacterOutput;
          localFogPass.atmosphere.encode(encoder,{sceneGroup:proSceneBindGroups[record.viewSlot],
            targetGroup:proBufferBindGroups.atmosphere,width:record.viewWidth,height:record.viewHeight});
        }
        localFogPass.encode({encoder,...targets.getLocalFogTextures(),viewport,view,frame,volume,
          sourceRadiance:[0,0,0],sunShadow:sunReceiver(view,volume,frame)});
      },
      async prepareStaticSunShadows(meshes,{anchor,axes,bounds,volume}){
        mutableRigidResources();
        if(!staticSunShadows||!rigidPass||staticSunPreparation)throw Error('Static Sun shadow preparation unavailable or already started');
        if(!Array.isArray(meshes)||meshes.length<1||meshes.length>16)throw TypeError('Static Sun shadow requires1..16 meshes');
        const caster={anchor:{...anchor},axes:axes.map(a=>Array.from(a)),
          bounds:{min:Array.from(bounds.min),max:Array.from(bounds.max)},geometry:meshes.map(m=>rigidPass.shadowGeometry(m))};
        window.EngineStaticSunShadow.frame({...caster,worldSun:caster.axes[1]});
        staticSunPreparation=onStage('Static Sun shadow',()=>(cascadedSunShadows?window.EngineStaticSunShadow.createCascaded:window.EngineStaticSunShadow.create)(device));
        const created=await staticSunPreparation;
        if(disposed){await created.dispose();throw Error('Static Sun shadow closed during preparation');}
        try{
          await characterPass?.prepareForestLighting({cascadedSunShadows});
          if(disposed)throw Error('Forest character closed during preparation');
          caster.volume=volume?Object.freeze({...volume,center:Object.freeze([...volume.center]),
            axes:Object.freeze(volume.axes.map(a=>Object.freeze([...a]))),radii:Object.freeze([...volume.radii])}):null;
        }catch(error){await created.dispose();throw error;}
        staticSunCaster=caster;staticSunPass=created;
      },
      async prepareForestGrass({patch,materialMesh,anchor,axes,bounds}){
        mutableRigidResources();
        if(!rigidPass||grassPreparation)throw Error('Forest grass preparation unavailable or already started');
        const material=rigidPass.material(materialMesh);
        const context={anchor:['x','y','z'].map(k=>anchor[k]),axes:axes.map(a=>Array.from(a)),
          bounds:{min:Array.from(bounds.min),max:Array.from(bounds.max)},...material};
        grassPreparation=onStage('Forest grass',async()=>{
          const cover=window.EngineForestGrass.instances({patch,enabled:true,profile:'dense'});
          const pass=window.EngineForestGrass.create(device,{enabled:true,staticSunShadows,cascadedSunShadows,profile:'dense'});
          try{
            await pass.prepare();if(disposed)throw Error('Forest grass closed during preparation');
            grassCover=cover;grassPass=pass;grassContext=context;
          }catch(error){cover.dispose();await pass.dispose();throw error;}
        });
        await grassPreparation;
      },
      uploadRigidMesh(mesh,{colorURL,flipY=false,repeatTexture=false}={}){
        mutableRigidResources();
        if(typeof colorURL!=='string'||!colorURL||typeof flipY!=='boolean'||typeof repeatTexture!=='boolean')throw TypeError('Rigid atlas URL, flipY and repeatTexture required');
        const job=(async()=>{
        if(!rigidPreparation)rigidPreparation=onStage('Rigid surface',()=>window.EngineRigidPro.create(device,{staticSunShadows,cascadedSunShadows}));
        const created=await rigidPreparation;
        if(disposed){created.dispose();throw Error('Rigid renderer closed during creation');}
        rigidPass=created;
        const api=window.EngineWebGPUTextures;
        const bitmap=await api.loadBitmap(device,limitBitmapForTexture,colorURL,'RigidColor',{signal:rigidLifetime.signal,required:true});
        let entry;
        try{
          mutableRigidResources();if(!bitmap)throw Error('Rigid atlas missing');
          entry=api.createMipmappedTexture(device,bitmap,[255,255,255,255],'rgba8unorm-srgb',flipY);
          rigidTextures.add(entry.texture);await api.generateMipChains(device,[entry],'rgba8unorm-srgb',{checkOpen:mutableRigidResources});
          mutableRigidResources();
          const sampler=device.createSampler({minFilter:'linear',magFilter:'linear',mipmapFilter:'linear',maxAnisotropy:8,
            addressModeU:repeatTexture?'repeat':'clamp-to-edge',addressModeV:repeatTexture?'repeat':'clamp-to-edge'});
          return rigidPass.upload(mesh,entry.texture.createView(),sampler);
        }catch(error){if(entry){await device.queue.onSubmittedWorkDone().catch(()=>{});entry.texture.destroy();rigidTextures.delete(entry.texture);}throw error;}
        finally{bitmap?.close();}
        })();
        rigidUploads.add(job);job.then(()=>rigidUploads.delete(job),()=>rigidUploads.delete(job));
        return job;
      },
      drawRigidSurfaces(draws,viewport,view){
        if(!Array.isArray(draws))throw TypeError('Rigid draw list required');
        if(!draws.length)return;
        if(!rigidPass||!encoder||!frame?.proCharacterOutput||frame.skipSceneRender)throw Error('Rigid requires unfinished current view');
        ensureForestSunMap(frame,encoder,view);
        const sunShadow=sunReceiver(view,undefined,frame);
        const sceneHitView=targets.copyMetricDepthForCharacter(encoder);
        for(let i=0;i<draws.length;i++)rigidPass.encode(encoder,draws[i].mesh,{frame:draws[i].frame,viewport,sceneHitView,
          colorView:targets.state.fxColorView,hitView:targets.state.gbufHit0View,materialView:targets.state.gbufHit2View,
          depthView:targets.state.characterDepthView,clearDepth:i===0,sunShadow});
        if(grassPass&&frame.enableForestGrass!==false&&frame.enableForestGrass!==0){
          const selection=window.EngineForestGrass.select(grassCover,grassContext,view,viewport,frame.fov);
          grassPass.encode(encoder,selection,{viewSlot:frame.proCharacterOutput.viewSlot,frame:draws[0].frame,viewport,
            colorView:targets.state.fxColorView,hitView:targets.state.gbufHit0View,materialView:targets.state.gbufHit2View,
            sceneHitView,depthView:targets.state.characterDepthView,colorMap:grassContext.colorMap,sampler:grassContext.sampler,sunShadow});
        }
        frame.rigidComposed=true;
      },
      drawRocketPlume(draw,viewport){
        if(!draw?.particles?.length)return;
        if(!rocketPlumePass||!encoder||!frame?.proCharacterOutput||!frame.rigidComposed||frame.skipSceneRender)
          throw Error('Rocket plume requires current rigid view');
        rocketPlumePass.encode(encoder,{...draw,viewport,colorView:targets.state.fxColorView,
          depthView:targets.state.characterDepthView,sceneHitView:targets.state.gbufHit0View});
      },
      finishView(){return finishPendingView();},
      uploadCharacterMesh(mesh) {
        if (characterPass) return characterPass.uploadMesh(mesh);
        return Promise.resolve();
      },
      /**
       * Compose character for the current view immediately (before that view's
       * Pro finish). Call once per view after drawView — not deferred to endFrame.
       */
      hasForestCharacterLighting(){return !disposed&&!!staticSunCaster&&characterPass?.forestLightingReady()===true;},
      drawCharacter(drawState, viewport, lighting, shadow = null, timings = null, view = null) {
        if (!frame || !characterPass || frame.characterInRayScene) return;
        if (!drawState || !lighting || frame.skipSceneRender) return;
        if (!encoder) return;
        let forestLighting=null;
        if(view&&staticSunCaster&&characterPass.forestLightingReady()){
          ensureForestSunMap(frame,encoder,view);
          forestLighting={view:staticSunSnapshot?.view,nearView:staticSunSnapshot?.near?.view,packet:window.EngineForestCharacterLighting.pack({
            cascadedSunShadows,nearShadow:staticSunSnapshot?.near??null,
            shadow:staticSunSnapshot,...staticSunCaster,view,sunDir:frame.sunDir,
            shadows:frame.enableSun>0.5&&frame.enableShadows>0.5,fog:frame.enableSun>0.5&&frame.enableAtmosphere>0.5})};
          if(!(frame.enableSun>0.5))lighting={...lighting,rawDirectSun:0};
        }
        let start = timings ? performance.now() : 0;

        // Mono scene-copy: sample scene/focus copies, never the live attachment.
        targets.copySceneForCharacter(encoder);
        if (characterPass.setSceneReflectionView) {
          characterPass.setSceneReflectionView(targets.state.sceneCopyTextureView);
        }
        const proMode = !!frame.proCharacterOutput;
        if (proMode) {
          // Pro character writes Hit2.rg motion; samples focus without attaching it.
          if (characterPass.setSceneDepthView) {
            characterPass.setSceneDepthView(targets.state.focusTextureView);
          }
        } else {
          // Monolithic: refresh focus COPY per view before writing focus.ba motion.
          // Once/frame left the right stereo/compare half stale before the second draw.
          targets.copyFocusForCharacter(encoder);
          if (characterPass.setSceneDepthView) {
            characterPass.setSceneDepthView(targets.state.focusCopyTextureView);
          }
        }
        if (timings) {
          const now = performance.now(); timings.copy = (timings.copy || 0) + now - start; start = now;
        }
        characterPass.draw(
          encoder,
          targets.state.sceneTextureView,
          targets.state.focusTextureView,
          drawState,
          viewport,
          lighting,
          shadow,
          proMode ? targets.state : null,
          targets.state.characterDepthView,
          timings,
          forestLighting,
        );
        if (timings) {
          const now = performance.now(); timings.surface = (timings.surface || 0) + now - start; start = now;
        }

        if (proMode && frame.proCharacterOutput && !frame.rasterRigidPending) {
          const { viewSlot, outputPassId, viewWidth, viewHeight, sunLensBindGroup } = frame.proCharacterOutput;
          targets.dispatchProRender(
            encoder,
            proPipelines,
            proSceneBindGroups[viewSlot],
            proBufferBindGroups,
            { outputPassId, outputOnly: true, viewWidth, viewHeight, sunLensBindGroup },
          );
          frame.proCharacterOutput = null;
        }
        frame.characterComposed = true;
        if (timings) timings['final-output'] = (timings['final-output'] || 0) + performance.now() - start;
      },
      endFrame() {
        if (disposed || !encoder) throw new Error('RHI has no active frame');
        finishPendingView();
        exposureMeter?.encode(encoder, targets.state.fxColorView, proPipelines.isCoreReady() && frame.autoExposure === true && !frame.skipSceneRender);
        const tw = targets.state.targetWidth;
        const th = targets.state.targetHeight;
        // Actual drawView rectangles from overlayViews — never guess equal halves.
        const views = overlayViews.length > 0
          ? overlayViews.slice(0, MAX_POST_VIEWS)
          : [{ x: 0, y: 0, width: tw, height: th }];
        if (frameAdmission) {
          frameAdmission.begin(encoder,{postUniformBuffer:postUniformBuffers[0]});
          if (refitPublication) refitPass.reduceStatus(encoder, refitPublication, frameAdmission);
          else frameAdmission.reduceBuffer(encoder, emptyStatus);
        }

        postUniformData[0] = tw;
        postUniformData[1] = th;
        postUniformData[2] = frame.computePostMode;
        postUniformData[3] = frame.computeSharpness;
        postUniformData[4] = frame.frameGenerationMode || 0;
        postUniformData[5] = frame.skipSceneRender ? 1 : 0;
        postUniformData[6] = frame.frameGenerationMotionX || 0;
        postUniformData[7] = frame.frameGenerationMotionY || 0;
        postUniformData[8] = frame.frameAlpha;
        postUniformData[9] = frame.resetMotionBlur ? 1 : 0;
        postUniformData[10] = frame.dofMode || 0;
        postUniformData[11] = frame.frameGenerationRadialMotion || 0;
        postUniformData[12] = frame.motionBlurAmount || 0;
        postUniformData[13] = frame.pathDenoise || 0;
        postUniformData[14] = frame.fov || 60;
        postUniformData[15] = -1; // Browser primary rays flip screen Y.
        postUniformData[23] = 0; // Ordinary post until browser spatial scheduling is implemented.
        const cam = frame.postCamera;
        postUniformData[19] = cam?.previousFov || frame.fov || 60;
        if (cam) {
          // Subtract in CPU double precision before uploading camera-relative floats.
          postUniformData[16] = 0;
          postUniformData[17] = 0;
          postUniformData[18] = 0;
          postUniformData[20] = cam.camForward.x;
          postUniformData[21] = cam.camForward.y;
          postUniformData[22] = cam.camForward.z;
          postUniformData[24] = cam.camRight.x;
          postUniformData[25] = cam.camRight.y;
          postUniformData[26] = cam.camRight.z;
          postUniformData[28] = cam.camUp.x;
          postUniformData[29] = cam.camUp.y;
          postUniformData[30] = cam.camUp.z;
          postUniformData[32] = cam.prevCamPos.x - cam.camPos.x;
          postUniformData[33] = cam.prevCamPos.y - cam.camPos.y;
          postUniformData[34] = cam.prevCamPos.z - cam.camPos.z;
          postUniformData[36] = cam.prevForward.x;
          postUniformData[37] = cam.prevForward.y;
          postUniformData[38] = cam.prevForward.z;
          postUniformData[40] = cam.prevRight.x;
          postUniformData[41] = cam.prevRight.y;
          postUniformData[42] = cam.prevRight.z;
          postUniformData[44] = cam.prevUp.x;
          postUniformData[45] = cam.prevUp.y;
          postUniformData[46] = cam.prevUp.z;
        }

        // Snapshot each view's uniforms into a dedicated buffer before any dispatch.
        for (let i = 0; i < views.length; i++) {
          const v = views[i];
          const vx = v.x || 0;
          const vy = v.y || 0;
          const vw = Math.max(1, v.width || tw);
          const vh = Math.max(1, v.height || th);
          postUniformData[48] = vx;
          postUniformData[49] = vy;
          postUniformData[50] = vx + vw;
          postUniformData[51] = vy + vh;
          device.queue.writeBuffer(postUniformBuffers[i], 0, postUniformData);
          if (frameAdmission) frameAdmission.preparePost(encoder, postUniformBuffers[i]);
        }

        // Display overlay after MB, once (uniform write — no pipeline recompile).
        blitUniformData[0] = frame.showCrosshair || 0;
        blitUniformData[1] = views.length;
        blitUniformData[2] = views.length === 2 ? views[0].x + views[0].width : 0;
        blitUniformData[3] = views.reduce((mask, view, index) =>
          mask | ((view.edgeAA ?? frame.enableAA > 0.5) ? (1 << index) : 0), 0);
        for (let i = 0; i < 2; i++) {
          const v = views[i] || views[0];
          // Browser blit FLIP_UV_Y=false; UV y=0 at top matches viewport y.
          blitUniformData[4 + i * 2] = (v.x + v.width * 0.5) / tw;
          blitUniformData[5 + i * 2] = (v.y + v.height * 0.5) / th;
        }
        device.queue.writeBuffer(blitUniformBuffer, 0, blitUniformData);

        // Character + Pro finish already ran per-view in drawCharacter.
        // Per-view: tile-max → neighbor-max → post (consumes tiles before sibling overwrite).
        // Skip tile compute when MB disabled/reset so stale dual-tile vectors cannot
        // leak when blur is re-enabled (tiles refresh on the next active frame).
        const runVelocityTiles = postUniformData[12] > 0.001 && postUniformData[9] < 0.5;
        const tileX = Math.ceil(targets.state.tileWidth / 8);
        const tileY = Math.ceil(targets.state.tileHeight / 8);
        const postX = Math.ceil(tw / 8);
        const postY = Math.ceil(th / 8);
        for (let i = 0; i < views.length; i++) {
          if (runVelocityTiles) {
            {
              const tileMaxPass = encoder.beginComputePass({ label: `post-tile-max-${i}` });
              tileMaxPass.setPipeline(tileMaxPipeline);
              tileMaxPass.setBindGroup(0, targets.state.tileMaxBindGroups[i]);
              tileMaxPass.dispatchWorkgroups(tileX, tileY);
              tileMaxPass.end();
            }
            {
              const tileNPass = encoder.beginComputePass({ label: `post-tile-neighbor-${i}` });
              tileNPass.setPipeline(tileNeighborPipeline);
              tileNPass.setBindGroup(0, targets.state.tileNeighborBindGroups[i]);
              tileNPass.dispatchWorkgroups(tileX, tileY);
              tileNPass.end();
            }
          }
          const computePass = encoder.beginComputePass({ label: `post-pass-${i}` });
          computePass.setPipeline(postPipeline);
          computePass.setBindGroup(0, targets.state.postBindGroups[i]);
          computePass.dispatchWorkgroups(postX, postY);
          computePass.end();
        }

        let admittedViews = null;
        if (frameAdmission) {
          admittedViews = targets.getWaterAdmissionViews();
          frameAdmission.compose(encoder, admittedViews, tw, th);
        }
        const blitPass = encoder.beginRenderPass({
          colorAttachments: [{
            view: targets.state.canvasTextureView,
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
          }],
        });
        const upscale = canvas.width > tw || canvas.height > th;
        blitPass.setPipeline((upscale ? requestUpscalePipeline() : null) || blitPipeline);
        blitPass.setBindGroup(0, admittedViews?.blitBindGroup ?? targets.state.blitBindGroup);
        blitPass.draw(6, 1, 0, 0);
        blitPass.end();

        targets.copyPostToHistory(encoder, !!admittedViews);
        // Bookend end after production work; resolve/copy stay on this encoder.
        const timingSlot = gpuTimer ? gpuTimer.endEncoder(encoder) : -1;
        try { device.queue.submit([encoder.finish()]); }
        catch (error) { staticSunPass?.discard(encoder);staticSunSnapshot=null;localFogPass?.discard(encoder);grassPass?.discard(encoder); targets.abortAerialComparison?.(error); abortTransmissionSample(); exposureMeter?.abort(encoder); characterPass?.abort?.(encoder); throw error; }
        if(staticSunSnapshot){
          staticSunPass.afterSubmit(encoder).catch(error=>{if(!disposed)console.error('Static Sun shadow retirement failed:',error);});
          staticSunSnapshot=null;
        }
        localFogPass?.afterSubmit(encoder).catch(error=>{if(!disposed)console.error('Local fog retirement failed:',error);});
        grassPass?.afterSubmit(encoder).catch(error=>{if(!disposed)console.error('Forest grass retirement failed:',error);});
        targets.afterAerialComparisonSubmit?.();
        if (transmissionSampleEncoder === encoder) {
          transmissionSampleEncoder = null;
          transmissionObserver.afterSubmit(encoder).catch(error => {
            if (!disposed) { console.error('Transmission observation failed:', error); requestTransmission('observer-readback'); }
          });
        }
        if (progressiveCore && !coreKickoffRequested) {
          coreKickoffRequested = true;
          device.queue.onSubmittedWorkDone().then(() => {
            if (!disposed) return proPipelines.requestCoreCompilation();
          }).catch(reportReflectionFailure);
        }
        if (primaryHitDiagnostics) {
          const view = primaryViews?.length === 1 ? primaryViews[0] : null;
          primaryFrame = view && view.x === 0 && view.y === 0 && view.width === tw && view.height === th
            ? { serial: ++primaryFrameSerial, generation: targets.state.generation, width: tw, height: th, view: { ...view } } : null;
        }
        exposureMeter?.afterSubmit(encoder);
        characterPass?.afterSubmit?.(encoder);
        if (refitPublication) refitPass.afterSubmit(encoder);
        refitStatusMonitor?.afterSubmit(encoder);
        refitPending = false;
        refitPublication = null;
        encoder = null;
        // Async map only after submit — never await GPU / onSubmittedWorkDone here.
        // Stamp immutable submit-time cohort into the query slot; never use later live context.
        if (timingSlot >= 0) {
          let submitContext;
          if (gpuTimer.correlateSubmitContext) {
            const relief = this.getReliefSourceStatus?.() ?? null;
            const reflection = this.getReflectionCompilationStatus?.() ?? null;
            submitContext = {
              renderWidth: tw,
              renderHeight: th,
              displayWidth: canvas.width,
              displayHeight: canvas.height,
              stereo: views.length > 1,
              reliefCurrent: relief?.current ?? null,
              reliefRequested: relief?.requested ?? null,
              reliefState: relief?.state ?? null,
              reliefPublication: Number.isSafeInteger(relief?.publication)
                ? relief.publication
                : null,
              // Same endFrame boundary as the timed encoder; not a later live read.
              // Witness completed canonical drawView(s) — not !skipSceneRender alone.
              actualSceneDraw: resolveActualSceneDrawWitness({
                frame,
                coreReady: proPipelines.isCoreReady?.() === true,
                drawnViewCount: overlayViews.length,
              }),
              atmosphereReady: typeof reflection?.atmosphereReady === 'boolean'
                ? reflection.atmosphereReady : null,
              reflectionBase: typeof reflection?.base === 'string' ? reflection.base : null,
              // Base assembled WGSL only when timed encoder recorded `pro-atmosphere`.
              // Ready-bank alone is not enough; clouds/compare/absent/abort → null.
              atmosphereAssembledWgslSha256: resolveAtmosphereAssembledWgslSha256Submit({
                digest: proPipelines.getAtmosphereAssembledWgslSha256?.() ?? null,
                encodedPassLabels: gpuTimer.encodedPassLabels?.(timingSlot) ?? null,
              }),
            };
          }
          gpuTimer.afterSubmit(timingSlot, submitContext);
        }
      },
    };
    } catch (error) {
      // A rejected constructor still owns its device. Drain siblings before
      // destroying it; rejection must never leave an orphaned GPU owner.
      rigidLifetime.abort();
      lease?.onDeviceLost(null);
      try {
      await primaryReadback?.close();
      await transmissionObserver?.close();
      await Promise.allSettled([proPipelines?.stopCompilation()]);
        await exposureMeter?.dispose();
        await refitPass?.dispose();
        await refitStatusMonitor?.dispose();
        await frameAdmission?.dispose();
        emptyStatus?.destroy();
        gpuTimer?.dispose();
        await sceneBuffers?.dispose();
        sceneTextures?.dispose();
        targets?.dispose();
        sunLensOwner?.dispose();
        await grassPass?.dispose();grassCover?.dispose();
      } finally {
        try { context?.unconfigure(); }
        finally { if (lease) await lease.release({ discard: true }); else device.destroy(); }
      }
      throw error;
    }
  }

  window.EngineWebGPURHI = {
    createWebGPURHI,
    captureQaRocketFrameBoundaryIfEnabled,
    resolveActualSceneDrawWitness,
    resolveAtmosphereAssembledWgslSha256Submit,
  };
})();
