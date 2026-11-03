(function () {
  const { limitBitmapForTexture, viewCameraBasis } = window.EngineRHIUtils;
  const { createWebGPUSceneTextures } = window.EngineWebGPUTextures;
  const { createWebGPUSceneBuffers } = window.EngineWebGPUSceneBuffers;
  const { createWebGPUPostPipelines } = window.EngineWebGPUPipelines;
  const { createWebGPUProRenderPipelines } = window.EngineWebGPUProPipelines;
  const { writeWebGPUUniforms } = window.EngineWebGPUUniforms;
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
  }) {
    const slots = createGpuTimingSlots(slotCount);
    const passLimit = passTiming ? Math.max(1, Math.min(240, maxTimedPasses | 0)) : 0;
    const queriesPerSlot = QUERIES_PER_SLOT + passLimit * 2;
    const resolveSlotBytes = Math.ceil(queriesPerSlot * TIMESTAMP_BYTES / 256) * 256;
    const passRecords = Array.from({ length: slots.capacity }, () => []);
    const passOverflow = new Uint8Array(slots.capacity);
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
    let epoch = 0;
    const slotEpoch = new Array(slots.capacity).fill(0), pendingMaps = new Set();
    const period = +timestampPeriod || 1;

    function deliverSample(gpuFrameMs, times, slot) {
      if (slotEpoch[slot] !== epoch || !Number.isFinite(gpuFrameMs) || typeof onSample !== 'function') return;
      const gpuPassMs = Object.create(null);
      for (let i = 0; i < passRecords[slot].length; i++) {
        const ms = timestampsToFrameMs(times[2 + i * 2], times[3 + i * 2], period);
        if (!Number.isFinite(ms)) continue;
        const label = passRecords[slot][i];
        gpuPassMs[label] = (gpuPassMs[label] || 0) + ms;
      }
      onSample(Object.freeze({ gpuFrameMs, gpuTimingEpoch: slotEpoch[slot],
        ...(passLimit ? { gpuPassMs: Object.freeze(gpuPassMs),
          gpuPassTruncated: !!passOverflow[slot] } : {}) }));
    }

    return {
      resetEpoch() {
        if (disposed || activeSlot >= 0) throw Error('GPU timing epoch requires a live idle encoder');
        if (epoch >= Number.MAX_SAFE_INTEGER) throw Error('GPU timing epoch exhausted');
        return ++epoch;
      },
      drain() { return Promise.all([...pendingMaps]).then(() => undefined); },
      wrapEncoder(rawEncoder) {
        if (!passLimit) return rawEncoder;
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
                if (records.length >= passLimit) {
                  passOverflow[activeSlot] = 1;
                  return value.call(target, descriptor);
                }
                const index = activeSlot * queriesPerSlot + 2 + records.length * 2;
                const pass = value.call(target, { ...descriptor, timestampWrites: {
                  querySet, beginningOfPassWriteIndex: index, endOfPassWriteIndex: index + 1,
                } });
                records.push(String(descriptor.label || key).slice(0, 128));
                return pass;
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
        slotEpoch[slot] = epoch;
        passRecords[slot].length = 0;
        passOverflow[slot] = 0;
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
        const queryCount = 2 + passRecords[slot].length * 2;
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
      afterSubmit(slot) {
        if (disposed || slot < 0) return;
        const buf = readbacks[slot];
        const work = Promise.resolve(buf.mapAsync(GPUMapMode.READ)).then(() => {
          if (disposed) {
            try { buf.unmap(); } catch (_) { /* ignore */ }
            slots.release(slot);
            return;
          }
          try {
            const copy = buf.getMappedRange(0, (2 + passRecords[slot].length * 2) * TIMESTAMP_BYTES).slice(0);
            const times = new BigUint64Array(copy);
            deliverSample(timestampsToFrameMs(times[0], times[1], period), times, slot);
          } finally {
            try { buf.unmap(); } catch (_) { /* ignore */ }
            slots.release(slot);
          }
        }).catch(() => {
          slots.release(slot);
        }).finally(() => pendingMaps.delete(work));
        pendingMaps.add(work);
      },
      cancelActive() {
        if (activeSlot >= 0) {
          slots.release(activeSlot);
          activeSlot = -1;
        }
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        this.cancelActive();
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
    timestampsToFrameMs,
    createGpuTimingSlots,
    createGpuFrameTimer,
  };

async function createWebGPURHI(canvas, {
    maxSpheres, maxBoxes = 32, maxLineLights = 8,
    reliefSourceCapability = 'full',
    reliefSourcePolicy = reliefSourceCapability === 'point-pair-v3-v4' ? 'point-pair'
      : reliefSourceCapability === 'parent-fine-v1' ? 'parent-fine' : 'legacy',
    progressiveCore = false, lazyPrimaryTransmission = false, adaptiveAerialField = false,
    primaryHitDiagnostics = false, primaryGlassDemand = false,
    groundTextureURL, nightTextureURL, labTextureURLs,
    primaryTransmission = true, primaryWater = true, worldGeometry = true,
    lineLighting = true, glassSkyStage = false, globalRelief = false,
    planetMeshAggregate = false, planetMeshExclusive = false, primaryPlanetSeed = false, primaryPointSeed = false,
    cooperativeAtmosphere = false, cloudTransport = true, lazyCloudTransport = false,
    characterMappedUploads = false, characterUploadAdmission = false,
    characterGpuRefit = false, onCharacterShadowFallback = null,
    initialSpecular = true, initialGlossy = true, forceGlossy = false,
    initialIndirect = true, forceIndirect = false, onStage: reportStage, signal,
    proPrimarySkyMiss = worldGeometry === true && cooperativeAtmosphere === false,
  }) {
    if (typeof adaptiveAerialField !== 'boolean') throw TypeError('Adaptive aerial field must be boolean');
    if (typeof primaryPointSeed !== 'boolean' || primaryPointSeed && !primaryPlanetSeed)
      throw TypeError('Point seed requires primary seed capability');
    if (typeof primaryPlanetSeed !== 'boolean' || primaryPlanetSeed && (!worldGeometry || !globalRelief || planetMeshAggregate))
      throw TypeError('Primary planet seed capability');
    if (typeof planetMeshAggregate !== 'boolean' || planetMeshAggregate && (!worldGeometry
        || reliefSourceCapability !== 'full' || reliefSourcePolicy !== 'legacy' || adaptiveAerialField)) throw TypeError('Planet mesh aggregate capability');
    if (typeof planetMeshExclusive !== 'boolean' || planetMeshExclusive && (!planetMeshAggregate || !globalRelief)) {
      throw TypeError('Exclusive planet mesh capability');
    }
    if (!['full', 'overview-v1', 'parent-fine-v1', 'single-point-v3', 'point-pair-v3-v4'].includes(reliefSourceCapability)
        || reliefSourceCapability !== 'full' && (!globalRelief || !worldGeometry)) throw TypeError('Relief source capability');
    if (!['legacy', 'point-pair', 'adaptive', 'parent-fine'].includes(reliefSourcePolicy)
        || reliefSourcePolicy !== 'legacy' && (!globalRelief || !worldGeometry)) throw TypeError('Relief source policy');
    if (typeof progressiveCore !== 'boolean') throw TypeError('Progressive core capability must be boolean');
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
    const outwardParams = typeof URLSearchParams === 'function'
      ? new URLSearchParams(typeof location === 'undefined' ? '' : location.search) : null;
    const privateSolarComparisonRequested = typeof location !== 'undefined'
      && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
      && outwardParams?.get('framePerf') === '1' && outwardParams.get('solarSkyCompare') === '1';
    const outwardQualificationRequested = privateSolarComparisonRequested
      && outwardParams.get('solarSkyVariant') === 'outward-components';
    let outwardPacketQualification = Object.freeze({ qualified: false, reason: 'no-qualified-publication' });
    const qualifyOutwardPacket = packet => {
      if (!outwardQualificationRequested) return Object.freeze({ qualified: false, reason: 'not-requested' });
      const qualify = window.EngineOutwardComponentsPacket?.qualify;
      if (typeof qualify !== 'function') throw Error('Shared outward packet qualifier missing');
      return qualify(packet);
    };
    const publishOutwardQualification = qualification => {
      if (outwardQualificationRequested) proPipelines.setSolarOutwardPacketQualified(qualification.qualified);
      outwardPacketQualification = qualification;
    };
    let gpuTimer = null;
    let primaryReadback = null;
    let adaptiveAerialOwner = null;
    let transmissionObserver = null, transmissionObserverJob = null, transmissionSampleEncoder = null;
    let exposureMeter = null;
    let primarySeedResource = null, primarySeedEncoder = null;
    const primarySeedSelection = [];
    let primarySeedSourceToken = Object.freeze({});
    const finishPrimarySeedFrame = () => {
      if (primarySeedEncoder) { primarySeedResource.finishFrame(primarySeedEncoder); primarySeedEncoder = null; }
    };
    const invalidatePrimarySeedSource = () => {
      primarySeedSourceToken = Object.freeze({});
      primarySeedResource?.setSource(primarySeedSourceToken);
    };
    let refitPass = null, frameAdmission = null, emptyStatus = null, refitStatusMonitor = null;
    let rigidPass=null,rigidPreparation=null,rocketPlumePass=null,rocketPlumePreparation=null;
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
    const solarSkyWitnessRequest=window.EngineSolarSkyPairOwner?.readRequest?.(typeof location==='undefined'?null:location)??null;
    const solarTimingAllowed=typeof location!=='undefined'&&['localhost','127.0.0.1','[::1]'].includes(location.hostname)
      &&new URLSearchParams(location.search).get('framePerf')==='1'&&new URLSearchParams(location.search).get('solarSkyCost')==='1';
    const solarTimingSelections=[];
    let solarTimingUniformContract=null;
    const uniformData = new Float32Array(uniformBufferSize / 4);
    const uniformBuffers = Array.from({ length: 3 }, () => device.createBuffer({
      size: uniformBufferSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST | (solarSkyWitnessRequest || primaryHitDiagnostics ? GPUBufferUsage.COPY_SRC : 0),
    }));
    // 52 f32: legacy 48 + viewRect (minXY, maxExclusiveXY). Dual snapshot buffers
    // so stereo/compare can write each view once before submit (no overwrite bug).
    const POST_UNIFORM_FLOATS = 52;
    const POST_UNIFORM_BYTES = POST_UNIFORM_FLOATS * 4;
    const MAX_POST_VIEWS = 2;
    const postUniformData = new Float32Array(POST_UNIFORM_FLOATS);
    const postUniformBuffers = Array.from({ length: MAX_POST_VIEWS }, () => device.createBuffer({
      size: POST_UNIFORM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST | GPUBufferUsage.STORAGE,
    }));
    const blitUniformData = new Float32Array(8);
    const blitUniformBuffer = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    let overlayViews = [];
    sceneBuffers = createWebGPUSceneBuffers(device, { maxSpheres, maxBoxes, maxLineLights, globalRelief, planetMeshAggregate,
      pointSeedSourceFactory: primaryPointSeed ? window.EnginePrimaryPointSeedResource.prepareSource : null,
      diagnosticCopySource:solarSkyWitnessRequest!==null||solarTimingAllowed||primaryHitDiagnostics });
    const planetFrameAdmission = planetMeshExclusive
      ? window.EnginePlanetMeshFrameAdmission.create(sceneBuffers, { maxViews: uniformBuffers.length }) : null;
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
      globalRelief,
      planetMeshAggregate, planetMeshExclusive, primaryPlanetSeed,
      cooperativeAtmosphere,
      cloudTransport,
      lineLighting,
      solarParentDirectionalBounds: !planetMeshAggregate && globalRelief && worldGeometry && !primaryWater && !privateSolarComparisonRequested,
    });
    // Do not pass Array.map's index into the optional relief-buffer parameter.
    if (primaryPlanetSeed) {
      const createSeed = primaryPointSeed ? window.EnginePrimaryPointSeedResource?.create : window.EnginePrimaryPlanetSeedResource?.create;
      if (typeof createSeed !== 'function') throw Error('Primary planet seed resource missing');
      await onStage(primaryPointSeed ? 'Pro Render · planet point seed' : 'Pro Render · planet raster seed', async () => {
        primarySeedResource = await createSeed(device, {layout:proPipelines.primaryPlanetSeedLayout, ...(primaryPointSeed ? {signal} : {})});
      });
      primarySeedResource.setSource(primarySeedSourceToken);
    }
    let proSceneBindGroups = uniformBuffers.map(buffer => proPipelines.createSceneBindGroup(buffer));
    let planetBindingTransaction = null;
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
    ensureReflectionPasses().catch(reportReflectionFailure);
    const postPipelines = await createWebGPUPostPipelines(device, {
      sceneFormat,
      canvasFormat: format,
      onStage,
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
      ? await window.EngineCharacterPass.createWebGPUPass(device, sceneFormat, {mappedUploads: characterMappedUploads})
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
    let primaryFrame = null, primaryViews = null, primarySources = null, primaryFrameSerial = 0;
    let lastAerialSelection = null;
    const aerialSelectionByView = [];
    if (primaryHitDiagnostics) {
      primaryReadback = window.EngineWebGPUPrimaryReadback.create({ device, targets,
        getFrame: () => primaryFrame, isClosed: () => disposed || !!signal?.aborted });
    }
    let encoder = null;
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
      const {viewSlot,outputPassId,viewWidth,viewHeight}=frame.proCharacterOutput;
      targets.dispatchProRender(encoder,proPipelines,proSceneBindGroups[viewSlot],proBufferBindGroups,
        {outputPassId,outputOnly:true,viewWidth,viewHeight});
      frame.proCharacterOutput=null;return true;
    }
    return {
      backend: 'webgpu',
      prepareSceneViews(views, options) { mutableRigidResources(); return planetFrameAdmission?.prepare(views, options) ?? true; },
      getPlanetMeshFrameStatus() { return planetFrameAdmission?.status() ?? null; },
      getPrimaryPlanetSourceToken() { mutableRigidResources(); return primarySeedResource ? primarySeedSourceToken : null; },
      installPrimaryPlanetCover(cover, options) {
        mutableRigidResources();
        if (!primarySeedResource) throw Error('Primary planet seed capability disabled');
        if (primaryPointSeed) throw Error('Point seed does not install raster covers');
        return primarySeedResource.install(cover, options);
      },
      getPrimaryPlanetSeedStatus() { return primarySeedResource?.status() ?? null; },
      setPrimaryPlanetSeedEnabled(enabled) {
        mutableRigidResources();
        if (!primarySeedResource) throw Error('Primary planet seed capability disabled');
        return primarySeedResource.setEnabled(enabled);
      },
      describePrimaryPlanetViews({frame: inputFrame, views, width, height}) {
        mutableRigidResources();
        if (!primarySeedResource) throw Error('Primary planet seed capability disabled');
        const fov = Math.fround(inputFrame.fov);
        return views.map(view => {
          const basis = viewCameraBasis(view), position = {}, forward = {};
          for (const axis of ['x','y','z']) {
            position[axis] = Math.fround(view.camPos[axis])-Math.fround(view.bodyCenter[axis]);
            forward[axis] = Math.fround(basis.forward[axis]);
          }
          return {position,forward,width:view.width??view.resolutionWidth??width,height:view.height??view.resolutionHeight??height,
            verticalFovDegrees:360/Math.PI*Math.atan(.5*Math.tan(fov*Math.PI/360))};
        });
      },
      getSceneLuminance() { return proPipelines.isCoreReady() ? exposureMeter?.getSnapshot() ?? null : null; },
      uploadGlobalRelief(packet) {
        mutableRigidResources();
        if (outwardQualificationRequested) packet = new Float32Array(packet);
        if (proPipelines.reliefSourceCapability === 'overview-v1') {
          window.EngineReliefSourceCapability.assertOverviewReliefPacket(packet);
        } else if (proPipelines.reliefSourceCapability === 'parent-fine-v1') {
          window.EngineReliefSourceCapability.assertParentFineReliefPacket(packet);
        } else if (proPipelines.reliefSourceCapability === 'single-point-v3') {
          window.EngineReliefSourceCapability.assertSinglePointReliefPacket(packet);
        } else if (proPipelines.reliefSourceCapability === 'point-pair-v3-v4') {
          window.EngineReliefSourceCapability.assertPointPairReliefPacket(packet);
        }
        const qualification = qualifyOutwardPacket(packet);
        sceneBuffers.uploadGlobalRelief(packet);
        invalidatePrimarySeedSource();
        publishOutwardQualification(qualification);
        proPipelines.markReliefPublication?.();
      },
      async preparePlanetMeshScene(scene, { signal: preparationSignal } = {}) {
        mutableRigidResources();
        preparationSignal?.throwIfAborted();
        if(!planetMeshAggregate)throw Error('Planet mesh aggregate capability disabled');
        const transaction=sceneBuffers.preparePlanetMeshScene(scene,{viewSlots:uniformBuffers.length});
        const previous=proSceneBindGroups;
        let candidate;
        try { candidate=uniformBuffers.map(buffer=>proPipelines.createSceneBindGroup(buffer,sceneBuffers.globalReliefBuffer,transaction.buffer)); }
        catch(error){await transaction.dispose();throw error;}
        let closed=false,committed=false,retirement=null;
        const check=()=>{mutableRigidResources();if(disposed||closed)throw Error('Planet mesh binding transaction closed');};
        const bindingTransaction=Object.freeze({
          commit(){check();preparationSignal?.throwIfAborted();if(committed)return;if(proSceneBindGroups!==previous)throw Error('Stale planet mesh binding transaction');
            transaction.commit();proSceneBindGroups=candidate;committed=true;},
          rollback(){check();if(!committed)return;if(proSceneBindGroups!==candidate)throw Error('Stale planet mesh binding rollback');
            transaction.rollback();proSceneBindGroups=previous;committed=false;},
          dispose(){if(retirement)return retirement;closed=true;retirement=transaction.dispose().then(()=>{
            if(planetBindingTransaction===bindingTransaction)planetBindingTransaction=null;
          }).catch(error=>{retirement=null;throw error;});return retirement;},
        });
        planetBindingTransaction=bindingTransaction;return bindingTransaction;
      },
      async preparePlanetReliefScene(packet, scene, { signal: preparationSignal } = {}) {
        mutableRigidResources(); preparationSignal?.throwIfAborted();
        if (!planetMeshAggregate || proPipelines.reliefSourceCapability !== 'full') {
          throw Error('Planet relief cohort requires the full aggregate source capability');
        }
        if (planetBindingTransaction) await planetBindingTransaction.dispose();
        mutableRigidResources(); preparationSignal?.throwIfAborted();
        const qualification = qualifyOutwardPacket(packet), previousQualification = outwardPacketQualification;
        const transaction = sceneBuffers.prepareGlobalRelief(packet, { planetMeshScene: scene, viewSlots: uniformBuffers.length });
        const previous = proSceneBindGroups;
        let candidate;
        try { candidate = uniformBuffers.map(buffer => proPipelines.createSceneBindGroup(buffer, transaction.buffer, transaction.terrainBuffer)); }
        catch (error) {
          // Keep the failed candidate reachable if its retirement fence fails;
          // the next source preparation can retry cleanup instead of wedging
          // the low-level relief/geometry mutex permanently.
          let pending = null;
          const cleanup = { dispose() {
            if (pending) return pending;
            pending = Promise.resolve(transaction.dispose()).then(() => {
              if (planetBindingTransaction === cleanup) planetBindingTransaction = null;
            }, failure => { pending = null; throw failure; });
            return pending;
          } };
          planetBindingTransaction = cleanup;
          try { await cleanup.dispose(); }
          catch (retirement) { throw new AggregateError([error, retirement], 'Planet relief binding cleanup failed'); }
          throw error;
        }
        let closed = false, committed = false, retirement = null;
        const check = () => {
          mutableRigidResources();
          if (disposed || closed) throw Error('Planet relief binding transaction closed');
        };
        const bindingTransaction = Object.freeze({
          commit() {
            check(); preparationSignal?.throwIfAborted();
            if (committed) return;
            if (proSceneBindGroups !== previous) throw Error('Stale planet relief binding transaction');
            try {
              transaction.commit(); proSceneBindGroups = candidate; committed = true;
              publishOutwardQualification(qualification); proPipelines.markReliefPublication?.();
            } catch (error) {
              try {
                transaction.rollback(); proSceneBindGroups = previous; committed = false;
                publishOutwardQualification(previousQualification);
              } catch (rollback) { throw new AggregateError([error, rollback], 'Planet relief cohort rollback failed'); }
              throw error;
            }
          },
          rollback() {
            check(); if (!committed) return;
            if (proSceneBindGroups !== candidate) throw Error('Stale planet relief binding rollback');
            transaction.rollback(); proSceneBindGroups = previous; committed = false;
            publishOutwardQualification(previousQualification); proPipelines.markReliefPublication?.();
          },
          dispose() {
            if (retirement) return retirement; closed = true;
            retirement = Promise.resolve(transaction.dispose()).then(() => {
              if (planetBindingTransaction === bindingTransaction) planetBindingTransaction = null;
            }, error => { retirement = null; throw error; });
            return retirement;
          },
        });
        planetBindingTransaction = bindingTransaction;
        return bindingTransaction;
      },
      invalidatePlanetMeshScene() {
        // Invalidation also retires a residency after the scene signal aborts.
        // It clears CPU admission only; it must not allocate or submit work.
        if (disposed) return false;
        if (encoder) throw Error('Planet mesh invalidation requires idle renderer');
        return sceneBuffers.invalidatePlanetMeshScene();
      },
      prepareGlobalRelief(packet, { signal: preparationSignal } = {}) {
        const prepare = () => {
        mutableRigidResources();
        preparationSignal?.throwIfAborted();
        const makeTransaction = (owned, sourceTransaction = null, deferred = false) => {
          let transaction = null, previous = null, candidate = null, closed = false, committed = false;
          const qualification = qualifyOutwardPacket(owned);
          let previousQualification = null;
          const check = () => {
            mutableRigidResources();
            if (disposed || closed) throw Error('Global relief transaction closed');
          };
          const allocate = () => {
            transaction = sceneBuffers.prepareGlobalRelief(owned); previous = proSceneBindGroups;
            previousQualification = outwardPacketQualification;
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
                  && window.EngineReliefSourceCapability.selectReliefSourceCapability(owned, {pointPair: reliefSourcePolicy === 'point-pair', adaptive: reliefSourcePolicy === 'adaptive', parentFine: reliefSourcePolicy === 'parent-fine'}) !== proPipelines.reliefSourceCapability) {
                throw Error('Stale global relief source capability');
              }
              if (!transaction) allocate();
              if (committed && proSceneBindGroups === candidate) return;
              if (proSceneBindGroups !== previous) throw Error('Stale global relief binding transaction');
              try {
                sourceTransaction?.commit(); transaction.commit(); proSceneBindGroups = candidate; committed = true;
                publishOutwardQualification(qualification);
                proPipelines.markReliefPublication?.();
                invalidatePrimarySeedSource();
              } catch (error) {
                const errors = [error];
                try { sourceTransaction?.rollback(); } catch (failure) { errors.push(failure); }
                try { transaction.rollback(); proSceneBindGroups = previous; publishOutwardQualification(previousQualification); } catch (failure) { errors.push(failure); }
                if (errors.length > 1) throw new AggregateError(errors, 'Global relief cohort commit rollback failed');
                throw error;
              }
            },
            rollback() {
              check(); sourceTransaction?.rollback(); transaction?.rollback();
              if (transaction) { proSceneBindGroups = previous; publishOutwardQualification(previousQualification); }
              if (committed) proPipelines.markReliefPublication?.(); committed = false;
              invalidatePrimarySeedSource();
            },
            dispose() {
              if (closed) return; closed = true;
              try { transaction?.dispose(); } finally { sourceTransaction?.dispose(); }
            },
          });
        };
        if (proPipelines.reliefSourceCapability === 'full') {
          return makeTransaction(outwardQualificationRequested ? new Float32Array(packet) : packet);
        }
        if (!(packet instanceof Float32Array)) throw TypeError('Global relief packet');
        const owned = outwardQualificationRequested ? new Float32Array(packet) : packet.slice();
        sceneBuffers.validateGlobalReliefPacket(owned);
        const capability = window.EngineReliefSourceCapability.selectReliefSourceCapability(owned, {pointPair: reliefSourcePolicy === 'point-pair', adaptive: reliefSourcePolicy === 'adaptive', parentFine: reliefSourcePolicy === 'parent-fine'});
        if (capability === proPipelines.reliefSourceCapability) {
          return makeTransaction(owned, null, true);
        }
        return proPipelines.prepareReliefSourceCapability(capability, { signal: preparationSignal }).then(sourceTransaction => {
          try { checkOpen(); if (disposed) throw Error('Renderer disposed'); }
          catch (error) { sourceTransaction.dispose(); throw error; }
          return makeTransaction(owned, sourceTransaction, true);
        });
        };
        mutableRigidResources();preparationSignal?.throwIfAborted();
        // Source publication has priority over an uncommitted geometry cook.
        // Drain its real buffer retirement before acquiring the relief owner.
        return planetMeshAggregate&&planetBindingTransaction
          ? Promise.resolve(planetBindingTransaction.dispose()).then(prepare) : prepare();
      },
      needsReliefRealFrame() { return proPipelines.needsReliefRealFrame?.() ?? false; },
      getReliefSourceStatus() { return proPipelines.getReliefSourceStatus?.() ?? null; },
      get characterGpuRefit() { return !!refitPass && refitEnabled; },
      prepareAerialField() { mutableRigidResources(); return proPipelines.prepareAerialField(); },
      getAerialFieldStatus() { return Object.freeze({ selection: lastAerialSelection, automatic: adaptiveAerialOwner.getStatus() }); },
      setAdaptiveAerialFieldEnabled(enabled) { mutableRigidResources();
        if(planetMeshAggregate&&enabled)throw Error('Aggregate geometry cannot use canonical aerial field');
        adaptiveAerialOwner.setRequested(enabled); },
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
      prepareSolarSkyComparison(options) { mutableRigidResources(); return proPipelines.prepareSolarSkyComparison(options); },
      getSolarSkyTimingStatus() { return Object.freeze({...proPipelines.getSolarSkyTimingStatus(),
        ...(outwardQualificationRequested ? { outwardPacketQualification } : {}),
        geometryRevision:sceneBuffers.getDiagnosticGeometryRevision?.()??null,targetGeneration:targets.state.generation,
        width:targets.state.targetWidth,height:targets.state.targetHeight,uniformContract:solarTimingUniformContract,
        trackedInputs:'mono current uniforms except temporal weights; terrain and relief publications',
        untrackedInputs:'rigid/character/light buffers, texture publications, GPU refits',
        workloadCertified:false}); },
      setSolarSkyTimingMode(mode) {
        mutableRigidResources();if(!solarTimingAllowed)throw Error('Solar timing selection requires explicit loopback QA');
        return proPipelines.setSolarSkyTimingMode(mode);
      },
      getSolarSkyComparisonStatus() { return Object.freeze({preparation:proPipelines.getSolarSkyComparisonStatus(),capture:targets.getSolarSkyComparisonStatus()}); },
      needsComparisonRealFrame() { return targets.getSolarSkyComparisonStatus().state === 'requested'
        || targets.getAerialComparisonStatus().state === 'requested'; },
      requestSolarSkyComparison({witnessPoint} = {}) {
        if (disposed || encoder || !proPipelines.isCoreReady() || !proPipelines.getSolarSkyComparisonRuntime()
            || frame?.cloudLayer?.enabled || !(frame?.enableAtmosphere >= 0.5)) return Promise.reject(Error('Solar comparison requires an idle prepared clear dry world'));
        if(witnessPoint!==undefined&&(!solarSkyWitnessRequest||!Number.isSafeInteger(witnessPoint?.x)||witnessPoint.x<0
          ||!Number.isSafeInteger(witnessPoint?.y)||witnessPoint.y<0))return Promise.reject(TypeError('Witness point requires explicit diagnostic buffers and integer coordinates'));
        return targets.requestSolarSkyComparison(witnessPoint??solarSkyWitnessRequest);
      },
      setAerialFieldEnabled(enabled) {
        mutableRigidResources();
        const automatic = adaptiveAerialOwner.getStatus();
        if (automatic.requested || automatic.active || adaptiveAerialOwner.needsRealFrame()) {
          throw Error('Finish disabling adaptive atmosphere before manual selection');
        }
        if (proPipelines.setAerialFieldEnabled(enabled)) exposureMeter?.invalidate();
      },
      waitForGpu() { return device.queue.onSubmittedWorkDone(); },
      waitForGpuTiming() { return gpuTimer?.drain() ?? Promise.resolve(); },
      beginGpuTimingEpoch() { mutableRigidResources(); return gpuTimer?.resetEpoch() ?? null; },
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
        lease?.onDeviceLost(null);
        rigidLifetime.abort();
        abortTransmissionSample();
        const transmissionStopped = transmissionObserver?.close();
        characterPass?.abort?.(encoder);
        finishPrimarySeedFrame();
        characterPass?.dispose?.();
        if (refitPending) { refitPass.abort(encoder); refitStatusMonitor?.abort(encoder); refitPending = false; refitPublication = null; }
        encoder = null;
        const compilationStopped = proPipelines.stopCompilation();
        const upscaleStopped = postPipelines.stopUpscaleCompilation();
        const primaryStopped = primaryReadback?.close();
        const aerialComparisonStopped = targets.closeAerialComparison?.();
        const solarComparisonStopped = targets.closeSolarSkyComparison?.();
        const adaptiveAerialStopped = adaptiveAerialOwner?.close();
        disposePromise = (async () => {
          let cleaned = false;
          // Pipeline compilation cannot be cancelled by the WebGPU API. Keep its
          // device alive until every already-started compiler promise settles.
          await Promise.allSettled([reflectionCompilePromise, ...Object.values(optionalJobs).map(job => job.promise), outputDofPromise, compilationStopped, upscaleStopped, primaryStopped, aerialComparisonStopped, solarComparisonStopped, adaptiveAerialStopped, transmissionStopped, transmissionObserverJob, rigidPreparation,rocketPlumePreparation,...rigidUploads]);
          await device.queue.onSubmittedWorkDone().catch(()=>{});
          await exposureMeter?.dispose();
          await primarySeedResource?.dispose();
          rigidPass?.dispose();rocketPlumePass?.dispose();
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
      getPrimaryHitSnapshot() {
        if (disposed || encoder) return Promise.reject(Error('Primary snapshot requires an open idle renderer'));
        if (!primaryReadback) return Promise.reject(Error('Primary hit diagnostics are disabled'));
        return primaryReadback.request();
      },
      getPrimarySourceSnapshot() {
        if (disposed || encoder) return Promise.reject(Error('Primary source requires an open idle renderer'));
        if (!primaryReadback) return Promise.reject(Error('Primary source diagnostics are disabled'));
        return primaryReadback.requestSource();
      },
      getSceneHdrSnapshot() {
        if(disposed||encoder)return Promise.reject(Error('Scene HDR snapshot requires an open idle renderer'));
        if(!primaryReadback)return Promise.reject(Error('Scene HDR diagnostics are disabled'));
        return primaryReadback.requestHdr();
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
            planetFrameAdmission?.abort();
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
        finishPrimarySeedFrame();
        if (!primaryWater && nextFrame.waterBodies?.length) {
          throw new Error('Scene topology requires primary water; recreate the renderer with that capability');
        }
        if (!cloudTransport && !lazyCloudTransport && nextFrame.cloudLayer?.enabled) {
          throw new Error('Scene requires cloud transport; recreate the renderer with that capability');
        }
        if (!primaryTransmission && ((nextFrame.gravityBodyRadius ?? 6371000) > 0.5 || nextFrame.waterBodies?.length)) {
          throw new Error('Scene topology requires primary transmission; recreate the renderer with that capability');
        }
        if (!worldGeometry && nextFrame.gravityBodyRadius !== 0) {
          throw new Error('Scene topology requires world geometry; recreate the renderer with that capability');
        }
        if (planetFrameAdmission?.begin(nextFrame.primaryViewCount ?? 0, nextFrame.skipSceneRender === true)) {
          nextFrame.frameAlpha = 1; nextFrame.resetMotionBlur = true; exposureMeter?.invalidate();
        }
        frame = nextFrame;
        if (adaptiveAerialOwner.beginFrame(!frame.skipSceneRender)) {
          frame.frameAlpha = 1; frame.resetMotionBlur = true; exposureMeter?.invalidate();
        }
        abortTransmissionSample();
        if (proPipelines.consumeReliefPublication?.(!frame.skipSceneRender)) {
          frame.frameAlpha = 1; frame.resetMotionBlur = true;
          exposureMeter?.invalidate();
        }
        if (lazyPrimaryTransmission && proPipelines.publishTransmission(!frame.skipSceneRender)) {
          frame.frameAlpha = 1;
          frame.resetMotionBlur = true;
          exposureMeter?.invalidate();
        }
        if (!frame.skipSceneRender && proPipelines.publishCore()) {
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
        if (primaryHitDiagnostics) { primaryViews = []; primarySources = []; }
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
        targets.beginFrame(frame);
        if (!frame.skipSceneRender && needsTransmissionObservation()) {
          try {
            transmissionObserver.beginSample(encoder, frame.primaryViewCount);
            transmissionSampleEncoder = encoder;
          } catch (error) { console.error('Transmission observation start failed:', error); requestTransmission('observer-start'); }
        }
        characterPass?.beginFrame?.({mappedUploadAllowed: frame.characterMappedUploadAllowed === true});
        rigidPass?.beginFrame();rocketPlumePass?.beginFrame();
      },
      drawView(view) {
        if(frame?.proCharacterOutput)throw Error('Previous view was not finished');
        frame.rigidComposed=false;
        // Match the f32 uniform comparisons, including conservative NaN behavior.
        glossyRequested = forceGlossy || !(Math.fround(frame.enableReflections) < 0.5
          || Math.fround(frame.reflectionBlurMethod) < 0.5);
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
          view,
          buffer: uniformBuffers[viewSlot],
          terrainTileUniform: sceneTextures.terrainTileUniform,
          planetMeshHeader: planetFrameAdmission ? planetFrameAdmission.header(viewSlot, view)
            : planetMeshAggregate ? sceneBuffers.writePlanetMeshView(viewSlot, view.camPos, view.bodyCenter) : 0,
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
            clouds: frame.cloudLayer?.enabled === true,
            aerialFieldView: { ...aerialView, bodyCoverage },
            solarSkyUniforms: null,
            primaryPlanetSeedBindGroup: null,
            solarSkyWitnessResources: solarSkyWitnessRequest && targets.isSolarSkyComparisonRequested()
              ? {uniform:uniformBuffers[viewSlot],terrain:sceneBuffers.terrainBuffer,relief:sceneBuffers.globalReliefBuffer} : null,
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
          if (primarySeedResource) {
            if (!primarySeedEncoder) { primarySeedResource.beginFrame(encoder); primarySeedEncoder = encoder; }
            const xyz = offset => ({x:uniformData[offset],y:uniformData[offset+1],z:uniformData[offset+2]});
            const seed = primarySeedResource.encodeView({encoder,
              ...(primaryPointSeed ? {pointSource:sceneBuffers.getPointSeedSource(),uniforms:uniformData,
                uniformBuffer:uniformBuffers[viewSlot],reliefBuffer:sceneBuffers.globalReliefBuffer} : {}),
              camera:{position:xyz(4),forward:xyz(72),right:xyz(76),up:xyz(80),fov:uniformData[7]},
              bodyCenter:xyz(56),radius:uniformData[89],token:primarySeedSourceToken,
              viewport:{x:proDispatch.viewOffsetX,y:0,width:viewWidth,height:viewHeight},
              targetWidth:targets.state.targetWidth,targetHeight:targets.state.targetHeight,
              coverageSampleIndex:uniformData[107]});
            proDispatch.primaryPlanetSeedBindGroup = seed.bindGroup;
            proDispatch.primaryPlanetSeedSelection = Object.freeze({enabled:primarySeedResource.status().enabled,
              admitted:seed.admitted,generation:seed.generation,revision:seed.revision,
              ...(primaryPointSeed ? {pointPlan:seed.planMetrics} : {})});
            // A new geometry authority invalidates accumulated primary history.
            const key = seed.admitted ? seed.generation + ':' + seed.revision : null;
            if (primarySeedSelection[viewSlot] !== key) {
              primarySeedSelection[viewSlot] = key;
              frame.frameAlpha = 1; frame.resetMotionBlur = true; uniformData[23] = 1;
              device.queue.writeBuffer(uniformBuffers[viewSlot],0,uniformData);
            }
          }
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
          if(solarTimingAllowed){
            if(frame.primaryViewCount!==1)throw Error('Solar cost QA requires exactly one primary view');
            proDispatch.solarTimingPipelines=proPipelines.getSolarSkyTimingPipelines();
            const selected=proDispatch.solarTimingPipelines.specularSolarLighting;
            if(solarTimingSelections[viewSlot]!==undefined&&solarTimingSelections[viewSlot]!==selected){
              frame.frameAlpha=1;frame.resetMotionBlur=true;uniformData[23]=1;
              device.queue.writeBuffer(uniformBuffers[viewSlot],0,uniformData);exposureMeter?.invalidate();
            }
            solarTimingSelections[viewSlot]=selected;
            // Previous-view fields and the deliberate AA coverage cycle are
            // not a fixed-view workload change. Other current uniforms are.
            solarTimingUniformContract=Object.freeze(Array.from(uniformData.subarray(0,108)).filter((_,i)=>i!==23&&i!==107));
          }
          if(!solarSkyWitnessRequest&&targets.isSolarSkyComparisonRequested())proDispatch.solarSkyUniforms=Array.from(uniformData);
          targets.dispatchProRender(
            encoder,
            proPipelines,
            proSceneBindGroups[viewSlot],
            proBufferBindGroups,
            proDispatch,
          );
          if (primaryHitDiagnostics) primaryViews.push({
            x: proDispatch.viewOffsetX, y: 0, width: viewWidth, height: viewHeight,
            source: proPipelines.reliefSourceCapability,
            uniforms: Array.from(uniformData),
            ...(primarySeedResource ? {primarySeed:proDispatch.primaryPlanetSeedSelection} : {}),
          });
          if (primaryHitDiagnostics) primarySources.push({ uniform: uniformBuffers[viewSlot],
            terrain: sceneBuffers.terrainBuffer, relief: sceneBuffers.globalReliefBuffer });
          frame.proCharacterOutput = frame.rasterCharacterPending || frame.rasterRigidPending
            ? { viewSlot, outputPassId, viewWidth, viewHeight } : null;
          targets.markViewDrawn();
          return;
        }

      },
      async prepareRocketPlume(){
        mutableRigidResources();
        if(!rocketPlumePreparation)rocketPlumePreparation=onStage('Rocket plume',
          ()=>window.EngineRocketPlume.create(device,{metricDepth:true,allowMultipleViewsPerEncoder:true}));
        const created=await rocketPlumePreparation;
        if(disposed){created.dispose();throw Error('Rocket plume closed during creation');}
        rocketPlumePass=created;
      },
      uploadRigidMesh(mesh,{colorURL,flipY=false}={}){
        mutableRigidResources();
        if(typeof colorURL!=='string'||!colorURL||typeof flipY!=='boolean')throw TypeError('Rigid atlas URL and flipY required');
        const job=(async()=>{
        if(!rigidPreparation)rigidPreparation=onStage('Rigid surface',()=>window.EngineRigidPro.create(device));
        const created=await rigidPreparation;
        if(disposed){created.dispose();throw Error('Rigid renderer closed during creation');}
        rigidPass=created;
        const api=window.EngineWebGPUTextures;
        const bitmap=await api.loadBitmap(device,limitBitmapForTexture,colorURL,'RigidColor',{signal:rigidLifetime.signal});
        let entry;
        try{
          mutableRigidResources();if(!bitmap)throw Error('Rigid atlas missing');
          entry=api.createMipmappedTexture(device,bitmap,[255,255,255,255],'rgba8unorm-srgb',flipY);
          rigidTextures.add(entry.texture);await api.generateMipChains(device,[entry],'rgba8unorm-srgb',{checkOpen:mutableRigidResources});
          mutableRigidResources();
          const sampler=device.createSampler({minFilter:'linear',magFilter:'linear',mipmapFilter:'linear',maxAnisotropy:8});
          return rigidPass.upload(mesh,entry.texture.createView(),sampler);
        }catch(error){if(entry){await device.queue.onSubmittedWorkDone().catch(()=>{});entry.texture.destroy();rigidTextures.delete(entry.texture);}throw error;}
        finally{bitmap?.close();}
        })();
        rigidUploads.add(job);job.then(()=>rigidUploads.delete(job),()=>rigidUploads.delete(job));
        return job;
      },
      drawRigidSurfaces(draws,viewport){
        if(!Array.isArray(draws))throw TypeError('Rigid draw list required');
        if(!draws.length)return;
        if(!rigidPass||!encoder||!frame?.proCharacterOutput||frame.skipSceneRender)throw Error('Rigid requires unfinished current view');
        const sceneHitView=targets.copyMetricDepthForCharacter(encoder);
        for(let i=0;i<draws.length;i++)rigidPass.encode(encoder,draws[i].mesh,{frame:draws[i].frame,viewport,sceneHitView,
          colorView:targets.state.fxColorView,hitView:targets.state.gbufHit0View,materialView:targets.state.gbufHit2View,
          depthView:targets.state.characterDepthView,clearDepth:i===0});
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
      drawCharacter(drawState, viewport, lighting, shadow = null, timings = null) {
        if (!frame || !characterPass || frame.characterInRayScene) return;
        if (!drawState || !lighting || frame.skipSceneRender) return;
        if (!encoder) return;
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
        );
        if (timings) {
          const now = performance.now(); timings.surface = (timings.surface || 0) + now - start; start = now;
        }

        if (proMode && frame.proCharacterOutput && !frame.rasterRigidPending) {
          const { viewSlot, outputPassId, viewWidth, viewHeight } = frame.proCharacterOutput;
          targets.dispatchProRender(
            encoder,
            proPipelines,
            proSceneBindGroups[viewSlot],
            proBufferBindGroups,
            { outputPassId, outputOnly: true, viewWidth, viewHeight },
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
          frameAdmission.begin(encoder);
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
        planetFrameAdmission?.validate();
        const primaryView = primaryViews?.length === 1 ? primaryViews[0] : null;
        const submittedPrimary = primaryHitDiagnostics && primaryView && primaryView.x === 0 && primaryView.y === 0
          && primaryView.width === tw && primaryView.height === th
          ? { serial: primaryFrameSerial + 1, generation: targets.state.generation, width: tw, height: th, view: { ...primaryView } } : null;
        if (submittedPrimary) primaryReadback.encodeSource(encoder, submittedPrimary, primarySources[0]);
        try { device.queue.submit([encoder.finish()]); }
        catch (error) { primaryReadback?.abortSource(encoder, error); finishPrimarySeedFrame(); planetFrameAdmission?.abort(); targets.abortAerialComparison?.(error); targets.abortSolarSkyComparison?.(error); abortTransmissionSample(); exposureMeter?.abort(encoder); characterPass?.abort?.(encoder); throw error; }
        primaryReadback?.afterSourceSubmit(encoder);
        finishPrimarySeedFrame();
        planetFrameAdmission?.finish({ rendered: proPipelines.isCoreReady() && !frame.skipSceneRender });
        targets.afterAerialComparisonSubmit?.();
        targets.afterSolarSkyComparisonSubmit?.();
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
          primaryFrame = submittedPrimary;
          if (submittedPrimary) primaryFrameSerial = submittedPrimary.serial;
        }
        exposureMeter?.afterSubmit(encoder);
        characterPass?.afterSubmit?.(encoder);
        if (refitPublication) refitPass.afterSubmit(encoder);
        refitStatusMonitor?.afterSubmit(encoder);
        refitPending = false;
        refitPublication = null;
        encoder = null;
        // Async map only after submit — never await GPU / onSubmittedWorkDone here.
        if (timingSlot >= 0) gpuTimer.afterSubmit(timingSlot);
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
        finishPrimarySeedFrame(); await primarySeedResource?.dispose();
        await refitPass?.dispose();
        await refitStatusMonitor?.dispose();
        await frameAdmission?.dispose();
        emptyStatus?.destroy();
        gpuTimer?.dispose();
        await sceneBuffers?.dispose();
        sceneTextures?.dispose();
        targets?.dispose();
      } finally {
        try { context?.unconfigure(); }
        finally { if (lease) await lease.release({ discard: true }); else device.destroy(); }
      }
      throw error;
    }
  }

  window.EngineWebGPURHI = { createWebGPURHI };
})();
