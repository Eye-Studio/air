(function () {
  const {
    createRuntimeRaySourceProvider,
    buildRayPassWGSL,
    buildGlassTransportWGSL,
    buildSpecularTransportWGSL,
    buildDirectTransportWGSL,
    buildGlossyTransportWGSL,
    getGlassTransportStages,
    getSpecularTransportStages,
    DIRECT_TRANSPORT_STAGES,
    GLOSSY_TRANSPORT_STAGES,
    PASSES,
    PRO_RENDER_CORE_ORDER,
    PRO_RENDER_REFLECTION_ORDER,
    PRO_RENDER_OPTIONAL_ORDER,
  } = window.EngineRayPassManifest;

  const GBUF_FORMAT = 'rgba16float';
  const HIT_FORMAT = 'rgba32float';
  // Layout metadata is loaded before the WebGPU availability check.
  const COMPUTE = globalThis.GPUShaderStage?.COMPUTE ?? 4;
  const ST = (access, format) => ({ access, format, viewDimension: '2d' });

  const PASS_LAYOUT_KEY = {
    trace: 'primary',
    direct: 'shade',
    resolve: 'effects',
    preview: 'effects',
    glass: 'glass',
    transmissionFallback: 'glass',
    specular: 'specular',
    glossy: 'glossy',
    indirect: 'indirect',
    atmosphere: 'atmosphere',
    atmosphereClouds: 'atmosphere',
    output: 'finish',
    outputDof: 'finish',
    outputRadiance: 'finish',
    outputResolved: 'finish',
    focusMetadata: 'finish',
    outputResolvedReactive: 'finishReactive',
  };

  const PRO_BUFFER_LAYOUT_ENTRIES = {
    primary: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('write-only', HIT_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
    ],
    shade: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('read-only', HIT_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 4, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
    ],
    effects: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('read-only', HIT_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 4, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 5, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
    ],
    glass: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('read-only', HIT_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 4, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 8, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
    ],
    specular: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('read-only', HIT_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 4, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 8, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 9, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
    ],
    glossy: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('read-only', HIT_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 8, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
      { binding: 9, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
    ],
    indirect: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('read-only', HIT_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 8, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 9, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
    ],
    atmosphere: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('read-only', HIT_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 5, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
      { binding: 9, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
    ],
    finish: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('read-only', HIT_FORMAT) },
      { binding: 1, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 3, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 5, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 6, visibility: COMPUTE, storageTexture: ST('write-only', 'rgba16float') },
      { binding: 7, visibility: COMPUTE, storageTexture: ST('write-only', GBUF_FORMAT) },
    ],
  };

  PRO_BUFFER_LAYOUT_ENTRIES.finishReactive = [...PRO_BUFFER_LAYOUT_ENTRIES.finish,
    { binding: 8, visibility: COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } }];

  const PRO_BUFFER_BINDINGS = {
    primary: [0, 1, 2, 3],
    shade: [0, 1, 2, 3, 4],
    effects: [0, 1, 2, 3, 4, 5],
    glass: [0, 1, 2, 3, 4, 8],
    specular: [0, 1, 2, 3, 4, 8, 9],
    glossy: [0, 1, 2, 3, 8, 9],
    indirect: [0, 1, 2, 3, 8, 9],
    atmosphere: [0, 1, 2, 3, 5, 9],
    finish: [0, 1, 2, 3, 5, 6, 7],
    finishReactive: [0, 1, 2, 3, 5, 6, 7, 8],
  };

  const AERIAL_FIELD_ENTRIES = {
    aerialFieldProduce: [
      { binding: 0, visibility: COMPUTE, storageTexture: ST('read-only', HIT_FORMAT) },
      { binding: 2, visibility: COMPUTE, storageTexture: ST('read-only', GBUF_FORMAT) },
      { binding: 10, visibility: COMPUTE, storageTexture: ST('write-only', 'rgba32float') },
    ],
    aerialFieldResolve: [...PRO_BUFFER_LAYOUT_ENTRIES.atmosphere,
      { binding: 10, visibility: COMPUTE, storageTexture: ST('read-only', 'rgba32float') }],
  };

  const PRO_BUFFER_VIEW_KEYS = [
    'gbufHit0View',
    'gbufHit1View',
    'gbufHit2View',
    'gbufHit3View',
    'litColorView',
    'fxColorView',
    'sceneOutView',
    'focusOutView',
    'fxScratchView',
    'fxTempView',
  ];

  const ALL_PASS_IDS = [
    ...PRO_RENDER_CORE_ORDER,
    ...PRO_RENDER_REFLECTION_ORDER,
    ...PRO_RENDER_OPTIONAL_ORDER,
  ];

  async function assertShaderClean(module) {
    const shaderInfo = await module.getCompilationInfo();
    const shaderErrors = shaderInfo.messages.filter((message) => message.type === 'error');
    if (shaderErrors.length > 0) {
      throw new Error(shaderErrors.map((message) => message.message).join('\n'));
    }
  }

  function sceneBindGroupLayoutEntries(stage) {
    return [
      { binding: 0, visibility: stage, buffer: { type: 'uniform' } },
      { binding: 1, visibility: stage, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: stage, sampler: {} },
      { binding: 3, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 4, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 5, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 6, visibility: stage, buffer: { type: 'read-only-storage' } },
      { binding: 7, visibility: stage, buffer: { type: 'read-only-storage' } },
      { binding: 8, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 9, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 10, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 11, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 12, visibility: stage, buffer: { type: 'read-only-storage' } },
      { binding: 13, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 14, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 15, visibility: stage, texture: { sampleType: 'float' } },
      { binding: 16, visibility: stage, buffer: { type: 'read-only-storage' } },
      { binding: 17, visibility: stage, buffer: { type: 'read-only-storage' } },
      { binding: 18, visibility: stage, buffer: { type: 'read-only-storage' } },
    ];
  }

  function createCompilerAdmission({ canStartBackground, assertOpen }) {
    const queued = [], live = new Set();
    let running = false, stopped = false, scheduled = false;
    const notify = () => {
      if (scheduled) return;
      scheduled = true;
      Promise.resolve().then(() => { scheduled = false; pump(); });
    };
    function pump() {
      if (running || stopped || !queued.length) return;
      let index;
      try {
        index = queued.findIndex(job => !job.isBackground());
        if (index < 0) {
          if (!canStartBackground()) return;
          index = 0;
        }
      } catch (error) {
        for (const job of queued.splice(0)) job.reject(error);
        return;
      }
      const job = queued.splice(index, 1)[0];
      running = true;
      Promise.resolve().then(() => {
        if (stopped) throw Error('Pro renderer disposed');
        assertOpen();
        return job.work();
      }).then(job.resolve, job.reject).finally(() => { running = false; notify(); });
    }
    return Object.freeze({
      enqueue(work, { isBackground = () => false } = {}) {
        if (typeof work !== 'function' || typeof isBackground !== 'function') throw TypeError('Compiler admission job');
        if (stopped) return Promise.reject(Error('Pro renderer disposed'));
        const promise = new Promise((resolve, reject) => { queued.push({ work, isBackground, resolve, reject }); });
        live.add(promise);
        promise.then(() => live.delete(promise), () => live.delete(promise));
        notify(); return promise;
      },
      notify,
      stop() {
        if (stopped) return;
        stopped = true;
        for (const job of queued.splice(0)) job.reject(Error('Pro renderer disposed'));
      },
      async whenIdle() { while (live.size) await Promise.allSettled([...live]); },
      snapshot() { return { queued: queued.length, running, stopped }; },
    });
  }

  function compilerPriorityIsForeground(priority) {
    const pending = [priority], visited = new Set();
    while (pending.length) {
      const current = pending.pop();
      if (visited.has(current)) continue;
      visited.add(current);
      if (current.foreground) return true;
      for (const parent of current.parents) pending.push(parent);
    }
    return false;
  }

  async function createWebGPUProRenderPipelines(device, options) {
    const pipelineCache = options.pipelineCache ?? null;
    const { atmosphereQueryBudget = 0 } = options;
    if (!Number.isFinite(atmosphereQueryBudget) || atmosphereQueryBudget < 0 || atmosphereQueryBudget > 1e-4)
      throw TypeError('Atmosphere query budget must be in 0..1e-4');
    const pointSampleFusion = options.pointSampleFusion !== false;
    const { globalSupportStep = true } = options;
    const { lineLightGeometry = true } = options;
    if(typeof lineLightGeometry!=='boolean')throw TypeError('lineLightGeometry must be boolean');
    const { dryWaterSource = false } = options;
    if(typeof dryWaterSource!=='boolean'||dryWaterSource&&options.primaryWater!==false)
      throw TypeError('Dry source requires primaryWater=false');
    if (typeof globalSupportStep !== 'boolean') throw TypeError('globalSupportStep must be boolean');
    const { maxSpheres, sceneBuffers, sceneTextures, onStage, signal, primaryTransmission = true, primaryWater = true, worldGeometry = true, orbitalGeometry = true, lineLighting = true, glassSkyStage = false, globalRelief = false, cooperativeAtmosphere = false, cloudTransport = true } = options;
    const { proPrimarySkyMiss = worldGeometry === true && cooperativeAtmosphere === false } = options;
    const { primarySkyViewState = false } = options;
    if (typeof primarySkyViewState !== 'boolean' || primarySkyViewState && (!worldGeometry || primaryWater
      || !proPrimarySkyMiss || cooperativeAtmosphere || cloudTransport || options.primarySkyQueries
      || options.primarySolarQueries || options.localShadowQueries || options.secondaryTransportOrigins))
      throw TypeError('Primary sky view state requires ordinary dry clear scalar world Direct');
    if (primarySkyViewState && (typeof window.EnginePrimarySkyView?.split !== 'function'
      || typeof window.EnginePrimarySkyView?.createOwner !== 'function'))
      throw Error('Shared primary sky view source and owner required');
    const { reliefDirectionalBounds = globalRelief && worldGeometry && !primaryWater } = options;
    const { solarParentDirectionalBounds = reliefDirectionalBounds && !primaryWater } = options;
    const { primaryGlassDemand = false } = options;
    const { progressiveCore = false } = options;
    const { secondaryTransportOrigins = false } = options;
    const { localEmitterDemand = false } = options;
    if (typeof localEmitterDemand !== 'boolean') throw TypeError('Local emitter demand must be boolean');
    if (localEmitterDemand && (secondaryTransportOrigins || options.localShadowQueries || options.primarySkyQueries
      || options.primarySolarQueries || primaryGlassDemand))
      throw TypeError('Local emitter demand requires compatible ordinary transport graphs');
    if (localEmitterDemand && (typeof window.EngineLocalEmitterAbsence?.build !== 'function'
      || typeof window.EngineLocalEmitterVariantOwner?.create !== 'function'))
      throw Error('Shared local emitter source and lifecycle modules required');
    if(typeof secondaryTransportOrigins!=='boolean')throw TypeError('Secondary transport origins must be boolean');
    if(secondaryTransportOrigins&&typeof window.EngineSecondaryTransportOrigins?.apply!=='function')
      throw Error('Shared secondary transport origin builder required');
    const { localShadowQueries = false } = options;
    if(typeof localShadowQueries!=='boolean'||localShadowQueries&&primaryWater)
      throw TypeError('Local shadow queries require an explicit dry Direct capability');
    if(localShadowQueries&&typeof window.EngineDirectShadowQueryBuilder?.getStageCatalog!=='function')
      throw Error('Shared local shadow query builder required');
    const directStages=localShadowQueries?window.EngineDirectShadowQueryBuilder.getStageCatalog():DIRECT_TRANSPORT_STAGES;
    const { lazyPrimaryTransmission = false } = options;
    const { sunLensTransmission = false } = options;
    if(typeof sunLensTransmission!=='boolean')throw TypeError('Sun lens transmission capability must be boolean');
    if(sunLensTransmission&&typeof window.EngineSunLensTransmission?.shader!=='function')throw Error('Sun lens transmission module required');
    const sunLensAPI=sunLensTransmission?window.EngineSunLensTransmission:null;
    const sunLensDescriptor=sunLensAPI?.layout();
    const sunLensLayout=sunLensDescriptor?device.createBindGroupLayout(sunLensDescriptor):null;
    const hasSunLens=id=>!!sunLensAPI&&sunLensAPI.passes.includes(id);
    const { reliefSourceCapability = 'full' } = options;
    if (!['full', 'overview-v1', 'regional-v1', 'single-point-v3', 'point-pair-v3-v4'].includes(reliefSourceCapability)
        || reliefSourceCapability !== 'full' && (!globalRelief || !worldGeometry)) {
      throw TypeError('Relief source capability requires a compatible world');
    }
    if (typeof lazyPrimaryTransmission !== 'boolean' || lazyPrimaryTransmission && (!primaryTransmission || primaryGlassDemand))
      throw TypeError('Lazy primary transmission capability');
    if (lazyPrimaryTransmission && typeof pipelineCache?.getCompute !== 'function')
      throw TypeError('Lazy primary transmission requires shared pipeline cache');
    if (typeof progressiveCore !== 'boolean') throw TypeError('Progressive core capability must be boolean');
    if (typeof primaryGlassDemand !== 'boolean' || primaryGlassDemand && !primaryTransmission) throw TypeError('Primary Glass demand capability');
    if (typeof reliefDirectionalBounds !== 'boolean'
      || reliefDirectionalBounds && (!globalRelief || !worldGeometry)) throw TypeError('Directional relief capability');
    if (typeof solarParentDirectionalBounds !== 'boolean'
      || solarParentDirectionalBounds && (!reliefDirectionalBounds || primaryWater)) throw TypeError('Solar parent relief capability');
    if (typeof proPrimarySkyMiss !== 'boolean' || proPrimarySkyMiss && cooperativeAtmosphere) throw TypeError('Pro primary sky ownership');
    const { primarySkyQueries = false, primarySolarQueries = false } = options;
    if (typeof primarySkyQueries !== 'boolean' || primarySkyQueries && (!worldGeometry || primaryWater || !proPrimarySkyMiss || cooperativeAtmosphere || localShadowQueries && !primarySolarQueries))
      throw TypeError('Primary sky queries require an independent dry scalar world Direct graph');
    if (primarySkyQueries && typeof window.EngineDirectSkyQueryBuilder?.createSkyQueryDirectTransport !== 'function')
      throw Error('Shared primary sky query builder required');
    if (typeof primarySolarQueries !== 'boolean' || primarySolarQueries && !primarySkyQueries)
      throw TypeError('Primary solar queries require primary sky queries');
    if (primarySolarQueries && typeof window.EngineDirectQueryComposer?.composeSkySolarTransport !== 'function')
      throw Error('Shared Direct query composer required');
    if (primarySolarQueries && localShadowQueries && typeof window.EngineDirectQueryComposer?.composeOptimizedClearDirectTransport !== 'function')
      throw Error('Shared local Direct query composer required');
    const directCatalog = primarySolarQueries && localShadowQueries ? window.EngineDirectQueryComposer.getClearStageCatalog()
      : primarySolarQueries ? window.EngineDirectQueryComposer.getStageCatalog()
      : primarySkyQueries ? window.EngineDirectSkyQueryBuilder.getStageCatalog() : directStages;
    if (typeof cloudTransport !== 'boolean') throw TypeError('cloudTransport must be boolean');
    if (typeof cooperativeAtmosphere !== 'boolean') throw TypeError('cooperativeAtmosphere must be boolean');
    if (cooperativeAtmosphere && (!worldGeometry || primaryWater)) throw TypeError('Cooperative atmosphere requires a dry world');
    if (typeof primaryTransmission !== 'boolean') throw new TypeError('primaryTransmission must be boolean');
    if (typeof primaryWater !== 'boolean') throw new TypeError('primaryWater must be boolean');
    if (typeof worldGeometry !== 'boolean') throw new TypeError('worldGeometry must be boolean');
    if (typeof orbitalGeometry !== 'boolean') throw new TypeError('orbitalGeometry must be boolean');
    if (typeof globalRelief !== 'boolean') throw new TypeError('globalRelief must be boolean');
    if (typeof lineLighting !== 'boolean') throw new TypeError('lineLighting must be boolean');
    const glassStages = getGlassTransportStages({primaryWater, glassSkyStage});
    const specularStages = getSpecularTransportStages({primaryWater});
    // Without primary water/ring hits, specular never consumes the glass output.
    const reflectionPassOrder = PRO_RENDER_REFLECTION_ORDER.filter(id => primaryTransmission || id !== 'glass');
    // Match native: a world's base image already contains its atmosphere.
    const canonicalCoreOrder = worldGeometry ? [...PRO_RENDER_CORE_ORDER, 'atmosphere',
      ...(cloudTransport && cooperativeAtmosphere ? ['atmosphereClouds'] : [])] : PRO_RENDER_CORE_ORDER.slice();
    const corePassOrder = lazyPrimaryTransmission ? [...canonicalCoreOrder, 'transmissionFallback'] : canonicalCoreOrder;
    const ray = createRuntimeRaySourceProvider(window.EngineShaderChunks.webgpuRay);
    const computeStage = GPUShaderStage.COMPUTE;

    const sceneLayoutDescriptor = {
      entries: sceneBindGroupLayoutEntries(computeStage),
    };
    const sceneBindGroupLayout = device.createBindGroupLayout(sceneLayoutDescriptor);

    const proBufferLayouts = {};
    const pipelineLayouts = {};
    for (const layoutKey of Object.keys(PRO_BUFFER_LAYOUT_ENTRIES)) {
      if (layoutKey === 'finishReactive') continue;
      proBufferLayouts[layoutKey] = device.createBindGroupLayout({
        entries: PRO_BUFFER_LAYOUT_ENTRIES[layoutKey],
      });
    }

    const bankKey = (capability, enabled) => `${capability}/${enabled ? 'clouds' : 'clear'}`;
    const makeBank = (enabled, capability = reliefSourceCapability) => ({ reliefSourceCapability: capability,
      cloudTransport: enabled, pipelines: {}, compilePromises: {}, transportGraphs: {}, compilePriorities: new Map(),
      preparationRecords: new Map(), preparationSnapshot: Object.freeze([]), paused: false });
    const banks = new Map();
    const bankFor = (capability, enabled) => {
      const key = bankKey(capability, enabled);
      if (!banks.has(key)) banks.set(key, makeBank(enabled, capability));
      return banks.get(key);
    };
    let activeBank = bankFor(reliefSourceCapability, cloudTransport);
    let { pipelines, transportGraphs } = activeBank;
    let compilationStopped = false;
    let localEmitterOwner = null, localEmitterSnapshot = null, localEmitterView = null, localEmitterViewBank = null;
    let previewPipelines = null;
    const emitterOff = Object.freeze({ headlamp: false, lineLights: false });
    let skyIndirect = null, skyIndirectPreparation = null;
    let pointSkyIndirect = null, pointSkyPreparation = null, pointSkyBank = null, pointSkyPolicy = null;
    let indirectContinuation = null, indirectContinuationPreparation = null, indirectContinuationBank = null, indirectContinuationPolicy = null;
    let indirectContinuationPublished = false, indirectContinuationRequested = true;
    const settleSkyOwners = async work => {
      const jobs = [skyIndirect, pointSkyIndirect, indirectContinuation].filter(Boolean).map(owner => {
        try { return Promise.resolve(work(owner)); } catch (error) { return Promise.reject(error); }
      });
      const results = await Promise.allSettled(jobs);
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
      if (errors.length) throw new AggregateError(errors, 'Sky indirect lifecycle failed');
    };
    const foregroundPreparations = new Set();
    let transmissionObserved = !lazyPrimaryTransmission;
    const foregroundBlocked = () => !transmissionObserved || foregroundPreparations.size > 0;
    const compilerAdmission = createCompilerAdmission({
      canStartBackground: () => !foregroundBlocked(),
      assertOpen() { signal?.throwIfAborted(); if (compilationStopped) throw Error('Pro renderer disposed'); },
    });
    const onCompilerAbort = () => { compilerAdmission.stop(); localEmitterSnapshot = null; localEmitterOwner?.abort(); };
    signal?.addEventListener('abort', onCompilerAbort, { once: true });
    function retainForeground(promise) {
      foregroundPreparations.add(promise);
      const release = () => { foregroundPreparations.delete(promise); compilerAdmission.notify(); };
      promise.then(release, release); return promise;
    }
    function foregroundScope(work) {
      // Hold the complete family, including gaps between awaited leaf stages.
      const token = {};
      foregroundPreparations.add(token);
      try { return retainForeground(Promise.resolve(work())); }
      catch (error) { return retainForeground(Promise.reject(error)); }
      finally { foregroundPreparations.delete(token); compilerAdmission.notify(); }
    }
    let cloudDemand = cloudTransport, cloudUpgrade = null, cloudReady = false, cloudFailure = null;
    const reliefUpgrades = new Map(), reliefFailures = new Map(), reliefConsumers = new Map();
    let reliefPublication = 0, reliefRequested = null;
    let reliefHistoryPending = false;
    let aerialFieldEnabled = false;
    const aerialFieldLayouts = {};
    const aerialFieldLayout = id => aerialFieldLayouts[id] ||= device.createBindGroupLayout({ entries: AERIAL_FIELD_ENTRIES[id] });
    const requireBankOpen = bank => {
      signal?.throwIfAborted();
      if (compilationStopped) throw new Error('Pro renderer disposed');
      if (bank.paused) {
        const error = new Error('Cloud transport preparation deferred'); error.name = 'AbortError'; throw error;
      }
    };
    const transports = {
      direct: { stages: directCatalog, build: buildDirectTransportWGSL, entry: 'directMain' },
      glass: { stages: glassStages, build: buildGlassTransportWGSL, entry: 'glassMain' },
      specular: { stages: specularStages, build: buildSpecularTransportWGSL, entry: 'specularMain' },
      glossy: { stages: GLOSSY_TRANSPORT_STAGES, build: buildGlossyTransportWGSL, entry: 'glossyMain' },
    };
    const stageOwner = passId => Object.entries(transports).find(([, transport]) => transport.stages.some(stage => stage.id === passId));
    const usesSkyQueries = bank => primarySkyQueries && bank.cloudTransport === false;
    const transportStages = (id, bank) => id === 'direct' && primarySkyQueries && !usesSkyQueries(bank)
      ? DIRECT_TRANSPORT_STAGES : transports[id].stages;
    const transportGraph = (id, bank = activeBank) => {
      const { transportGraphs } = bank;
      if (transportGraphs[id]) return transportGraphs[id];
      let graph = transports[id].build(ray, { maxSpheres, worldGeometry, orbitalGeometry, primaryWater, dryWaterSource, lineLightGeometry, lineLighting, glassSkyStage, globalRelief, cooperativeAtmosphere, cloudTransport: bank.cloudTransport, proPrimarySkyMiss, reliefDirectionalBounds,
        solarParentDirectionalBounds: solarParentDirectionalBounds && bank.cloudTransport === false,
        reliefSourceCapability: bank.reliefSourceCapability,
        globalSupportStep: globalSupportStep && pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'
          && primaryWater === false && bank.cloudTransport === false,
        pointSampleFusion: pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'
          && primaryWater === false && bank.cloudTransport === false });
      if(id==='direct'&&localShadowQueries&&!primarySkyQueries)graph=window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(graph);
      if(id==='direct'&&usesSkyQueries(bank))graph=primarySolarQueries
        ?localShadowQueries?window.EngineDirectQueryComposer.composeOptimizedClearDirectTransport(graph)
          :window.EngineDirectQueryComposer.composeSkySolarTransport(graph)
        :window.EngineDirectSkyQueryBuilder.createSkyQueryDirectTransport(graph);
      if(secondaryTransportOrigins)graph=window.EngineSecondaryTransportOrigins.apply(graph,window.EngineWgslModuleSelector);
      if (id === 'direct' && primarySkyViewState) {
        if (bank.cloudTransport) throw Error('Primary sky view state cannot prepare a cloud bank');
        const split = window.EnginePrimarySkyView.split(graph.files['direct-prepare.wgsl'], window.EngineWgslModuleSelector);
        bank.primarySkyViewSource = split.producer;
        graph = {...graph, files:{...graph.files, 'direct-prepare.wgsl':split.consumer}};
      }
      if (Object.keys(graph.files).join() !== transportStages(id, bank).map(stage => stage.file).join()) {
        throw new Error(`${id} shader graph does not match its dispatch stages`);
      }
      for (const other of banks.values()) {
        if (!(primarySkyQueries && id === 'direct') && other.transportGraphs[id] && other.transportGraphs[id].manifest.bytesPerPixel !== graph.manifest.bytesPerPixel) {
          throw new Error(`${id} cloud variant changed transport storage stride`);
        }
      }
      return transportGraphs[id] = graph;
    };
    const directPlans = new WeakMap();
    const mappedAtmosphereOwners = new WeakSet();
    const solarAtmosphereOwners = new WeakSet();
    function directTransportPlan() {
      if (!transportGraphs.direct || !pipelines.direct) throw new Error('Direct transport pipelines not ready');
      const graph = transportGraphs.direct;
      let plan = directPlans.get(graph);
      if (!plan) {
        const stages = Object.freeze((localShadowQueries && graph.manifest.executionStageIds
          ? window.EngineDirectShadowQueryBuilder.executionStages(graph) : transportStages('direct', activeBank))
          .map(stage => Object.freeze({ ...stage })));
        const recordStride = graph.manifest.bytesPerPixel;
        const key = JSON.stringify({ recordStride, tileBytes: graph.manifest.tileABI?.bytes,
          stages: stages.map(stage => [stage.id, Boolean(stage.readonly), stage.workgroupsZ ?? 1]) });
        const dispatchRules = graph.manifest.directionalQueries
          ? window.EngineDirectQueryComposer.getQueryDispatchRules(graph.manifest) : null;
        const demandRules = dispatchRules ? window.EngineDirectQueryComposer.getQueryDemandRules(graph.manifest) : null;
        plan = Object.freeze({ key, stages, recordStride, dispatchRules, demandRules }); directPlans.set(graph, plan);
      }
      return plan;
    }
    const transportLayoutDescriptors = Object.fromEntries(['write', 'read'].map(key => [key, { entries: [
      { binding: 0, visibility: COMPUTE, buffer: { type: key === 'read' ? 'read-only-storage' : 'storage' } },
      { binding: 1, visibility: COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 } },
    ] }]));
    const transportLayouts = Object.fromEntries(Object.entries(transportLayoutDescriptors)
      .map(([key, descriptor]) => [key, device.createBindGroupLayout(descriptor)]));
    const primarySkyDescriptors = primarySkyViewState ? {
      empty:{entries:[]},
      storage:{entries:[{binding:0, visibility:COMPUTE, buffer:{type:'storage', minBindingSize:16}}]},
      uniform:{entries:[{binding:0, visibility:COMPUTE, buffer:{type:'uniform', minBindingSize:16}}]},
    } : null;
    const primarySkyLayouts = primarySkyViewState ? Object.fromEntries(Object.entries(primarySkyDescriptors)
      .map(([key, descriptor]) => [key, device.createBindGroupLayout(descriptor)])) : null;
    let primarySkyOwner = null, primarySkyEncoder = null, primarySkyDisposed = false;
    function closePrimarySkyView(encoder, discard) {
      if (!primarySkyEncoder) return;
      if (encoder !== primarySkyEncoder) throw Error('Primary sky view frame encoder mismatch');
      if (discard) primarySkyOwner.discard(); else primarySkyOwner.submitted();
      primarySkyEncoder = null;
    }
    function preparePrimarySkyView(encoder, sceneGroup, slot) {
      requireBankOpen(activeBank);
      if (!encoder || typeof encoder !== 'object' || typeof encoder.beginComputePass !== 'function'
          || !sceneGroup || typeof sceneGroup !== 'object' || !Number.isInteger(slot) || slot < 0 || slot >= 3)
        throw TypeError('Primary sky view requires an encoder, scene group and slot 0..2');
      if (primarySkyDisposed) throw Error('Primary sky view owner disposed');
      if (!activeBank.pipelines.primarySkyViewPrepare || !activeBank.primarySkyViewSource)
        throw Error('Primary sky view producer is not ready for active bank');
      if (primarySkyEncoder && primarySkyEncoder !== encoder) throw Error('Primary sky view frame encoder mismatch');
      if (!primarySkyOwner) primarySkyOwner = window.EnginePrimarySkyView.createOwner({device,
        storageLayout:primarySkyLayouts.storage, uniformLayout:primarySkyLayouts.uniform,
        emptyGroups:[0,1].map(() => device.createBindGroup({layout:primarySkyLayouts.empty, entries:[]})), maxViews:3});
      if (!primarySkyEncoder) {
        primarySkyOwner.beginFrame({}); primarySkyEncoder = encoder;
      }
      const tokens = {slot, viewToken:sceneGroup, sourceToken:activeBank};
      primarySkyOwner.prepare(encoder, {...tokens, pipeline:activeBank.pipelines.primarySkyViewPrepare, sceneGroup});
      return primarySkyOwner.acquire({...tokens, encoder});
    }

    const reportStage = (label, work) => {
      if (typeof onStage !== 'function') {
        const result = work();
        return result && typeof result.then === 'function' ? result : Promise.resolve(result);
      }
      return onStage(label, work);
    };

    function layoutForPass(passId) {
      if (AERIAL_FIELD_ENTRIES[passId]) return aerialFieldLayout(passId);
      const owner = stageOwner(passId)?.[0];
      const key = PASS_LAYOUT_KEY[passId] || PASS_LAYOUT_KEY[owner] || owner;
      return proBufferLayouts[key] ||= device.createBindGroupLayout({ entries: PRO_BUFFER_LAYOUT_ENTRIES[key] });
    }

    function ensurePipelineLayout(passId) {
      if (!pipelineLayouts[passId]) {
        if (primarySkyViewState && passId === 'primarySkyViewPrepare') {
          return pipelineLayouts[passId] = device.createPipelineLayout({bindGroupLayouts:
            [sceneBindGroupLayout, primarySkyLayouts.empty, primarySkyLayouts.empty, primarySkyLayouts.storage]});
        }
        const owner = stageOwner(passId);
        const stage = owner?.[1].stages.find(stage => stage.id === passId);
        pipelineLayouts[passId] = device.createPipelineLayout({
          bindGroupLayouts: [sceneBindGroupLayout, layoutForPass(passId), ...(
            stage ? [transportLayouts[stage.readonly ? 'read' : 'write']] : hasSunLens(passId)?[sunLensLayout]:[]),
            ...(primarySkyViewState && passId === 'directPrepare' ? [primarySkyLayouts.uniform] : [])],
        });
      }
      return pipelineLayouts[passId];
    }

    function passLabel(passId, suffix) {
      const label = PASSES[passId]?.label || passId;
      return suffix ? `${label} · ${suffix}` : label;
    }

    // Updated only on preparation transitions; status polling reuses this snapshot.
    function notePreparation(bank, id, state) {
      const prior = bank.preparationRecords.get(id);
      if (prior?.state === state) return;
      const now = performance.now();
      const record = state === 'queued'
        ? { id, label: passLabel(id, 'pipeline'), state, queuedAt: now,
          startedAt: null, finishedAt: null, queueMs: null, preparationMs: null, durationMs: null }
        : { ...prior, id, label: passLabel(id, 'pipeline'), state };
      if (state === 'preparing') {
        record.startedAt = now;
        record.queueMs = Math.max(0, now - record.queuedAt);
      } else if (state !== 'queued') {
        record.finishedAt = now;
        record.durationMs = prior ? Math.max(0, now - prior.queuedAt) : 0;
        record.preparationMs = record.startedAt == null ? null : Math.max(0, now - record.startedAt);
      }
      bank.preparationRecords.set(id, Object.freeze(record));
      bank.preparationSnapshot = Object.freeze(Array.from(bank.preparationRecords.values()));
    }

    function pipelineGroupDescriptors(passId) {
      if (primarySkyViewState && passId === 'primarySkyViewPrepare') return [sceneLayoutDescriptor,
        primarySkyDescriptors.empty, primarySkyDescriptors.empty, primarySkyDescriptors.storage];
      if (AERIAL_FIELD_ENTRIES[passId]) return [sceneLayoutDescriptor, { entries: AERIAL_FIELD_ENTRIES[passId] }];
      const owner = stageOwner(passId);
      const stage = owner?.[1].stages.find(stage => stage.id === passId);
      const key = PASS_LAYOUT_KEY[passId] || PASS_LAYOUT_KEY[owner?.[0]] || owner?.[0];
      return [sceneLayoutDescriptor, { entries: PRO_BUFFER_LAYOUT_ENTRIES[key] },
        ...(stage ? [transportLayoutDescriptors[stage.readonly ? 'read' : 'write']] : hasSunLens(passId)?[sunLensDescriptor]:[]),
        ...(primarySkyViewState && passId === 'directPrepare' ? [primarySkyDescriptors.uniform] : [])];
    }

    async function prepareEmitterVariant(bank, passId, policy) {
      requireBankOpen(bank);
      const record = bank.localEmitterSources?.get(passId);
      if (!record) throw Error('Local emitter leaf source unavailable: ' + passId);
      // Initial OFF compilation is already owned by compilePass/admission.
      if (bank.compilePromises[passId]) await bank.compilePromises[passId];
      requireBankOpen(bank);
      if (!policy.headlamp && !policy.lineLights) return bank.pipelines[passId];
      return compilerAdmission.enqueue(async () => {
        requireBankOpen(bank);
        const code = window.EngineLocalEmitterAbsence.build(record.code, window.EngineWgslModuleSelector,
          { entryPoint: record.entryPoint, ...policy });
        let pipeline;
        if (pipelineCache) {
          pipeline = await pipelineCache.getCompute(device, { code, entryPoint: record.entryPoint,
            bindGroups: record.bindGroups, assertOpen: () => requireBankOpen(bank) });
        } else {
          const module = device.createShaderModule({ code, label: `pro-${passId}-emitter` });
          await assertShaderClean(module); requireBankOpen(bank);
          const descriptor = { label: `pro-${passId}-emitter-pipeline`, layout: record.layout,
            compute: { module, entryPoint: record.entryPoint } };
          pipeline = await (device.createComputePipelineAsync ? device.createComputePipelineAsync(descriptor)
            : device.createComputePipeline(descriptor));
        }
        requireBankOpen(bank);
        return pipeline;
      }, { isBackground: () => false });
    }

    function captureLocalEmitterFrame({ realFrame, headlamp, lineLights }) {
      if (!localEmitterOwner) return null;
      const requiredPasses = [...(activeBank.localEmitterSources?.keys() ?? [])].filter(id => activeBank.pipelines[id]);
      localEmitterSnapshot = localEmitterOwner.beginFrame({ realFrame, bank: activeBank,
        requiredPasses, policy: { headlamp, lineLights },
        fallbackPipelines: requiredPasses.map(passId => ({ passId, pipeline: activeBank.pipelines[passId] })) });
      if (realFrame) {
        const view = { ...pipelines };
        for (const row of localEmitterSnapshot.pipelines) view[row.passId] = row.pipeline;
        localEmitterView = Object.freeze(view); localEmitterViewBank = activeBank;
      }
      return localEmitterSnapshot;
    }

    function beginLocalEmitterFrame(request) {
      if (localEmitterOwner) requireBankOpen(activeBank);
      if (corePreparation && !corePreparation.isReady()) return null;
      return captureLocalEmitterFrame(request);
    }

    function dispatchPipelines() {
      if (corePreparation && !corePreparation.isReady()) return previewPipelines;
      return localEmitterOwner ? localEmitterViewBank === activeBank ? localEmitterView ?? {} : {} : pipelines;
    }

    function emitterPipelineView() {
      if (localEmitterOwner) requireBankOpen(activeBank);
      if (corePreparation && !corePreparation.isReady()) return previewPipelines;
      if (!localEmitterOwner) return pipelines;
      requireBankOpen(activeBank);
      if (!localEmitterSnapshot?.usable || localEmitterViewBank !== activeBank)
        throw Error('Local emitter bank is not published');
      return localEmitterView;
    }

    async function compilePass(passId, options = {}, bank = activeBank) {
      options.assertWanted?.();
      requireBankOpen(bank);
      if (passId === 'primarySkyViewPrepare' && (!primarySkyViewState || bank.cloudTransport))
        throw Error('Primary sky view producer is unavailable');
      const { pipelines, compilePromises } = bank;
      if (primarySkyQueries && stageOwner(passId)?.[0] === 'direct'
          && !transportStages('direct', bank).some(stage => stage.id === passId))
        throw new Error('Direct stage is unavailable in the requested source bank');
      // A retained family must not turn its own child into background work when
      // a cached source bank publishes while it is queued or between stages.
      const foregroundOwned = !AERIAL_FIELD_ENTRIES[passId] && (options.foregroundOwned === true || bank === activeBank);
      if (!primaryTransmission && (passId === 'glass' || stageOwner(passId)?.[0] === 'glass')) {
        throw new Error('Primary transmission is absent from this scene');
      }
      const { quiet = false } = options;
      if (pipelines[passId]) return pipelines[passId];
      let priority = bank.compilePriorities.get(passId);
      if (!priority) {
        priority = { foreground: false, parents: new Set() };
        bank.compilePriorities.set(passId, priority);
      }
      if (foregroundOwned) priority.foreground = true;
      if (!AERIAL_FIELD_ENTRIES[passId] && options.foregroundFamily) priority.parents.add(options.foregroundFamily);
      compilerAdmission.notify();
      const tracked = () => {
        const attempt = compilePromises[passId];
        if (compilerPriorityIsForeground(priority)) retainForeground(attempt);
        const releasePriority = () => {
          if (compilePromises[passId] === attempt && bank.compilePriorities.get(passId) === priority)
            bank.compilePriorities.delete(passId);
        };
        attempt.then(releasePriority, releasePriority);
        attempt.catch(error => {
          if (compilePromises[passId] === attempt) {
            delete compilePromises[passId];
            if (bank.preparationRecords.has(passId)) {
              let cancelled = compilationStopped || signal?.aborted || bank.paused;
              // Telemetry must not replace a rejection with an error-code getter failure.
              try { cancelled ||= error?.code === 'AIR_RELIEF_PREPARATION_CANCELLED'; } catch {}
              notePreparation(bank, passId, cancelled ? 'cancelled' : 'error');
            }
          }
        });
        return attempt;
      };
      if (compilePromises[passId]) return tracked();
      if (transports[passId]) {
        compilePromises[passId] = (async () => {
          transportGraph(passId, bank);
          if (passId === 'direct' && primarySkyViewState) await compilePass('primarySkyViewPrepare',
            {...options, foregroundFamily:priority}, bank);
          const stages = transportStages(passId, bank);
          for (const stage of stages) await compilePass(stage.id,
            { ...options, foregroundFamily: priority }, bank);
          pipelines[passId] = pipelines[stages.at(-1).id];
          return pipelines[passId];
        })();
        return tracked();
      }

      const report = (label, work) => {
        if (quiet) {
          const result = work();
          return result && typeof result.then === 'function' ? result : Promise.resolve(result);
        }
        return reportStage(label, work);
      };

      // Only leaf shaders enter the queue: transport families await their
      // children and must not hold the compiler slot while doing so.
      notePreparation(bank, passId, 'queued');
      compilePromises[passId] = compilerAdmission.enqueue(async () => {
        options.assertWanted?.();
        requireBankOpen(bank);
        const started = performance.now();
        notePreparation(bank, passId, 'preparing');
        console.info(`[WebGPU] compiling ${passId}`);
        onStage?.setDetail?.(`Pro Render · ${passId} · shader/pipeline`);
        const owner = stageOwner(passId);
        const stage = owner?.[1].stages.find(stage => stage.id === passId);
        const effectivePass = passId === 'atmosphereClouds' ? 'atmosphere' : passId;
        const fieldStage = Boolean(AERIAL_FIELD_ENTRIES[passId]);
        if (fieldStage && !bank.aerialFieldGraph) {
          if (bank.cloudTransport || bank.reliefSourceCapability !== 'full') throw Error('Aerial field source requires full clear bank');
          const source = buildRayPassWGSL(ray, 'atmosphere', { maxSpheres, worldGeometry: true, orbitalGeometry,
            primaryWater: false, lineLightGeometry, lineLighting, globalRelief, cloudTransport: false,
            primarySkyDeferred: false, pruneStageFunctions: false });
          const graph = window.EngineAerialField.build(source);
          const select = window.EngineWgslModuleSelector.selectStageModuleSource;
          bank.aerialFieldGraph = { aerialFieldProduce: select(graph.producer, 'aerialFieldMain'),
            aerialFieldResolve: select(graph.resolve, PASSES.atmosphere.entryPoints.compute) };
        }
        if (passId === 'primarySkyViewPrepare') transportGraph('direct', bank);
        let code = passId === 'primarySkyViewPrepare' ? bank.primarySkyViewSource
          : fieldStage ? bank.aerialFieldGraph[passId] : stage ? transportGraph(owner[0], bank).files[stage.file] : buildRayPassWGSL(ray, effectivePass, {
          maxSpheres, worldGeometry, orbitalGeometry, primaryWater, dryWaterSource, lineLightGeometry, lineLighting, globalRelief, cloudTransport: bank.cloudTransport, proPrimarySkyMiss,
          reliefSourceCapability: bank.reliefSourceCapability,
          globalSupportStep: globalSupportStep && pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'
            && primaryWater === false && bank.cloudTransport === false,
          pointSampleFusion: pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'
            && primaryWater === false && bank.cloudTransport === false,
          cooperativeAtmosphere: cooperativeAtmosphere && passId !== 'atmosphereClouds',
          primarySkyDeferred: cooperativeAtmosphere,
        });
        if (atmosphereQueryBudget > 0 && passId === 'atmosphere' && worldGeometry && !primaryWater
            && !bank.cloudTransport && !cooperativeAtmosphere) {
          if (!window.EngineAtmosphereQueryBudget?.build) throw Error('Atmosphere query-budget builder required');
          code = window.EngineAtmosphereQueryBudget.build(code, atmosphereQueryBudget);
          code = window.EngineWgslModuleSelector.selectStageModuleSource(code, PASSES.atmosphere.entryPoints.compute);
        }
        if(hasSunLens(passId))code=sunLensAPI.shader(code);
        if(passId==='atmosphere')bank.atmosphereShadowSource=code;
        if(passId==='trace')bank.primaryHistorySource=code;
        const entryPoint = passId === 'primarySkyViewPrepare' ? 'primarySkyViewPrepareMain'
          : passId === 'aerialFieldProduce' ? 'aerialFieldMain'
          : passId === 'aerialFieldResolve' ? PASSES.atmosphere.entryPoints.compute
          : stage ? owner[1].entry : PASSES[effectivePass].entryPoints.compute;
        if (localEmitterDemand && /\bfn\s+shade(?:Local)?Internal\s*\(/.test(code)) {
          bank.localEmitterSources ||= new Map();
          bank.localEmitterSources.set(passId, { code, entryPoint,
            bindGroups: pipelineGroupDescriptors(passId), layout: pipelineCache ? null : ensurePipelineLayout(passId) });
          code = window.EngineLocalEmitterAbsence.build(code, window.EngineWgslModuleSelector,
            { entryPoint, ...emitterOff });
        }
        let pipeline;
        if (pipelineCache) {
          // Cache owns module diagnostics and pipeline creation; hits do neither again.
          pipeline = await report(passLabel(passId, 'pipeline'), () => {
            requireBankOpen(bank);
            return pipelineCache.getCompute(device, { code, entryPoint, diagnosticStageId: passId,
              bindGroups: pipelineGroupDescriptors(passId), assertOpen: () => requireBankOpen(bank) });
          });
        } else {
        const module = await report(passLabel(passId, 'shader'), async () => {
          requireBankOpen(bank);
          const shaderModule = device.createShaderModule({ code, label: `pro-${passId}` });
          await assertShaderClean(shaderModule);
          return shaderModule;
        });
        requireBankOpen(bank);
        const descriptor = {
          label: `pro-${passId}-pipeline`,
          layout: ensurePipelineLayout(passId),
          compute: { module, entryPoint },
        };
        pipeline = await report(passLabel(passId, 'pipeline'), () => {
          requireBankOpen(bank);
          return device.createComputePipelineAsync
            ? device.createComputePipelineAsync(descriptor)
            : Promise.resolve(device.createComputePipeline(descriptor));
        });
        }
        signal?.throwIfAborted();
        if (compilationStopped) throw new Error('Pro renderer disposed');
        pipelines[passId] = pipeline;
        notePreparation(bank, passId, 'ready');
        console.info(`[WebGPU] ready ${passId} (${Math.round(performance.now() - started)} ms)`);
        return pipeline;
      }, { isBackground: () => !compilerPriorityIsForeground(priority) && (Boolean(AERIAL_FIELD_ENTRIES[passId]) || bank.reliefSourceCapability !== activeBank.reliefSourceCapability) });
      // Failed optional stages remain explicitly retryable without poisoning
      // admission for other requested features.
      return tracked();
    }

    if (localEmitterDemand) localEmitterOwner = window.EngineLocalEmitterVariantOwner.create({ prepare: prepareEmitterVariant });

    const prepareCanonicalCore = () => reportStage('Pro Render · core passes', async () => {
      const results = await Promise.allSettled(corePassOrder.map(passId => compilePass(passId, { quiet: true })));
      const failure = results.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    });
    const corePreparation = progressiveCore
      ? window.EngineProgressiveCore.create({ prepare: prepareCanonicalCore, signal }) : null;
    if (corePreparation) {
      for (const id of ['trace', 'preview', 'output']) await compilePass(id);
      previewPipelines = Object.freeze({ trace: pipelines.trace, preview: pipelines.preview, output: pipelines.output });
    } else await prepareCanonicalCore();

    function whenCorePrepared() { return corePreparation?.whenPrepared() ?? Promise.resolve(); }
    const transmissionPreparation = lazyPrimaryTransmission ? window.EngineTransmissionPreparation.create({
      prepare: async () => { await whenCorePrepared(); await compilePass('glass', { quiet: true }); }, signal,
    }) : null;
    let transmissionObserverPromise = null;
    function prepareTransmissionObserver() {
      if (!lazyPrimaryTransmission) return Promise.resolve(null);
      if (compilationStopped) return Promise.reject(Error('Pro renderer disposed'));
      if (!transmissionObserverPromise) {
        transmissionObserverPromise = (async () => {
          await whenCorePrepared();
          const assertOpen = () => { signal?.throwIfAborted(); if (compilationStopped) throw Error('Pro renderer disposed'); };
          assertOpen();
          const job = compilerAdmission.enqueue(() => {
            assertOpen();
            return window.EngineTransmissionDemandObserver.prepare({ device,
              source: ray.createRayProGBufferCommonWGSL(), functionRange: window.EngineWgslModuleSelector.functionRange,
              pipelineCache, assertOpen });
          });
          return job;
        })();
      }
      return transmissionObserverPromise;
    }
    function isTransmissionReady() {
      return !transmissionPreparation || transmissionPreparation.isReady() && Boolean(dispatchPipelines().glass);
    }
    function publishTransmission(realFrame) {
      if (typeof realFrame !== 'boolean') throw TypeError('Transmission publication requires real-frame status');
      if (!transmissionPreparation || !pipelines.glass) return false;
      return transmissionPreparation.publish(realFrame);
    }

    let primaryGlassDemandRuntime = null;
    let primaryGlassDemandEnabled = primaryGlassDemand;
    if (primaryGlassDemand) {
      const job = compilerAdmission.enqueue(() => window.EnginePrimaryGlassDemand.prepare({ device,
        source: ray.createRayProGBufferCommonWGSL(), functionRange: window.EngineWgslModuleSelector.functionRange,
        pipelineCache, assertOpen: () => { signal?.throwIfAborted(); if (compilationStopped) throw Error('Pro renderer disposed'); },
      }));
      primaryGlassDemandRuntime = await reportStage('Pro Render · primary Glass tile demand', () => job);
    }

    const requiredCloudPasses = () => [...new Set([...corePassOrder,
      ...(cooperativeAtmosphere ? ['atmosphereClouds'] : []),
      ...(transmissionPreparation?.getStatus().requestedBy ? ['glass'] : []),
      ...(indirectContinuationPolicy?.reconstruction && indirectContinuationPublished ? ['indirect'] : []),
      ...Object.keys(activeBank.pipelines), ...Object.keys(activeBank.compilePromises)])]
      .filter(id => !AERIAL_FIELD_ENTRIES[id] && !(primarySkyQueries && stageOwner(id)?.[0] === 'direct'));

    function setCloudTransportDemand(enabled) {
      if (typeof enabled !== 'boolean') throw TypeError('Cloud demand must be boolean');
      if (enabled && primarySkyViewState) throw Error('Primary sky view state cannot enable cloud transport');
      if (compilationStopped) throw new Error('Pro renderer disposed');
      const previousDemand = cloudDemand;
      cloudDemand = enabled;
      if (enabled && !previousDemand) cloudFailure = null;
      if (activeBank.cloudTransport) return;
      const target = bankFor(activeBank.reliefSourceCapability, true);
      target.paused = !enabled;
      if (!enabled) { cloudReady = false; return; }
      if (cloudUpgrade || cloudReady || cloudFailure) return;
      cloudUpgrade = (async () => {
        if (corePreparation) await corePreparation.whenPrepared();
        // Demand can grow while optional clear passes finish. Catch up before
        // publication; never expose a half-prepared cross-variant render graph.
        do {
          for (const id of requiredCloudPasses()) await compilePass(id, { quiet: true }, target);
          requireBankOpen(target);
        } while (requiredCloudPasses().some(id => !target.pipelines[id]));
        cloudReady = true;
      })().catch(error => {
        if (error?.name !== 'AbortError' && !compilationStopped && !signal?.aborted) cloudFailure = { error };
      }).finally(() => { cloudUpgrade = null; });
      retainForeground(cloudUpgrade);
    }

    function publishCloudTransport() {
      if (compilationStopped || !cloudDemand || !cloudReady || activeBank.cloudTransport) return false;
      const target = bankFor(activeBank.reliefSourceCapability, true);
      if (requiredCloudPasses().some(id => !target.pipelines[id])) {
        cloudReady = false; setCloudTransportDemand(true); return false;
      }
      activeBank = target;
      ({ pipelines, transportGraphs } = activeBank);
      cloudReady = false;
      return true;
    }

    // Full is absorbing; an incompatible specialized packet needs full source.
    const reliefCapabilityTarget = capability => activeBank.reliefSourceCapability === 'full' ? 'full'
      : capability === 'overview-v1' && activeBank.reliefSourceCapability === 'regional-v1' ? 'regional-v1'
      : capability === 'overview-v1' && activeBank.reliefSourceCapability !== 'overview-v1' ? 'full' : capability;
    const reliefTarget = capability => bankFor(reliefCapabilityTarget(capability), cloudDemand || activeBank.cloudTransport);
    const reliefBankReady = bank => requiredCloudPasses().every(id => Boolean(bank.pipelines[id]));
    function ensureReliefBank(capability) {
      signal?.throwIfAborted();
      if (compilationStopped) return Promise.reject(Error('Pro renderer disposed'));
      capability = reliefCapabilityTarget(capability);
      if (reliefTarget(capability) === activeBank) return Promise.resolve(activeBank);
      if (reliefFailures.has(capability)) return Promise.reject(reliefFailures.get(capability).error);
      if (reliefUpgrades.has(capability)) return reliefUpgrades.get(capability).catch(error => {
        if (error?.code === 'AIR_RELIEF_PREPARATION_CANCELLED' && reliefConsumers.get(capability) > 0) return ensureReliefBank(capability);
        throw error;
      });
      reliefRequested = capability;
      const job = (async () => {
        if (corePreparation) await corePreparation.whenPrepared();
        let target;
        do {
          target = reliefTarget(capability);
          target.paused = false;
          const assertWanted = () => {
            if (!(reliefConsumers.get(capability) > 0) && target.reliefSourceCapability !== activeBank.reliefSourceCapability) {
              const error = new Error('Relief source preparation no longer requested');
              error.code = 'AIR_RELIEF_PREPARATION_CANCELLED'; throw error;
            }
          };
          for (const id of requiredCloudPasses()) await compilePass(id, { quiet: true, assertWanted }, target);
          requireBankOpen(target);
        } while (target !== reliefTarget(capability) || !reliefBankReady(target));
        return target;
      })();
      const attempt = job.catch(error => {
        if (!compilationStopped && !signal?.aborted && error?.code !== 'AIR_RELIEF_PREPARATION_CANCELLED') reliefFailures.set(capability, { error });
        throw error;
      });
      reliefUpgrades.set(capability, attempt);
      attempt.finally(() => { if (reliefUpgrades.get(capability) === attempt) reliefUpgrades.delete(capability); }).catch(() => {});
      return attempt;
    }

    async function prepareReliefSourceCapability(capability, { signal: preparationSignal } = {}) {
      if (!['full', 'overview-v1', 'regional-v1', 'single-point-v3', 'point-pair-v3-v4'].includes(capability)) throw TypeError('Relief source capability');
      signal?.throwIfAborted();
      if (compilationStopped) throw Error('Pro renderer disposed');
      const leaseCapability = reliefCapabilityTarget(capability);
      reliefConsumers.set(leaseCapability, (reliefConsumers.get(leaseCapability) ?? 0) + 1);
      let released = false;
      const release = () => {
        if (released) return; released = true;
        const remaining = reliefConsumers.get(leaseCapability) - 1;
        if (remaining) reliefConsumers.set(leaseCapability, remaining); else reliefConsumers.delete(leaseCapability);
        if (!remaining && !reliefFailures.has(leaseCapability) && reliefRequested === leaseCapability && activeBank.reliefSourceCapability !== leaseCapability) {
          reliefRequested = reliefConsumers.keys().next().value ?? null;
        }
      };
      let lease;
      try {
        lease = window.EngineReliefPreparationLease.create(preparationSignal, release);
        await lease.wait(ensureReliefBank(capability)); lease.check();
      } catch (error) { lease?.dispose(); release(); throw error; }
      let closed = false, committed = false, previous = null, published = null, generation = 0;
      const checkOpen = () => {
        signal?.throwIfAborted();
        if (closed || compilationStopped) throw Error('Relief source transaction closed');
      };
      const check = () => { checkOpen(); lease.check(); };
      const isReady = () => {
        check();
        const target = reliefTarget(capability);
        if (target === activeBank) return true;
        const failure = reliefFailures.get(target.reliefSourceCapability);
        if (failure) throw failure.error;
        if (reliefBankReady(target)) return true;
        ensureReliefBank(capability).catch(() => {});
        return false;
      };
      return Object.freeze({
        capability,
        isReady,
        async whenReady() {
          check();
          await lease.wait(ensureReliefBank(capability));
          check();
        },
        commit() {
          check();
          if (committed) throw Error('Relief source transaction already committed');
          if (!isReady()) throw Error('Relief source preparation pending');
          committed = true;
          const target = reliefTarget(capability);
          if (target === activeBank) return false;
          previous = activeBank; published = target;
          activeBank = published;
          ({ pipelines, transportGraphs } = activeBank);
          generation = ++reliefPublication;
          cloudReady = false; cloudFailure = null;
          return true;
        },
        rollback() {
          checkOpen();
          if (!committed || !previous) return;
          if (reliefPublication !== generation || activeBank !== published) throw Error('Stale relief source rollback');
          activeBank = previous;
          ({ pipelines, transportGraphs } = activeBank);
          reliefPublication++;
          cloudReady = false; cloudFailure = null;
          previous = null; committed = false;
        },
        dispose() { closed = true; lease.dispose(); },
      });
    }

    async function compileReflectionPasses({ skipGlossy = false, skipIndirect = false, skipSpecular = false } = {}) {
      if (typeof skipGlossy !== 'boolean' || typeof skipIndirect !== 'boolean') throw new TypeError('Reflection demand must be boolean');
      validateSpecularBypass({ skipGlossy, skipIndirect, skipSpecular });
      return foregroundScope(async () => {
        if (corePreparation) await corePreparation.whenPrepared();
        const result = [];
        for (const passId of reflectionPassOrder) {
          if (lazyPrimaryTransmission && passId === 'glass') continue;
          if (skipSpecular && passId === 'specular') continue;
          if (skipGlossy && passId === 'glossy') continue;
          if (skipIndirect && passId === 'indirect') continue;
          result.push(await compilePass(passId, { quiet: true }));
        }
        return result;
      });
    }

    function sceneBindingEntries(buffer, reliefBuffer = sceneBuffers.globalReliefBuffer) {
      return [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: { buffer: sceneBuffers.sphereBuffer } },
          { binding: 2, resource: sceneTextures.sampler },
          { binding: 3, resource: sceneTextures.groundTextureView },
          { binding: 4, resource: sceneTextures.nightTextureView },
          { binding: 5, resource: sceneTextures.terrainTextureView },
          { binding: 6, resource: { buffer: sceneBuffers.boxBuffer } },
          { binding: 7, resource: { buffer: sceneBuffers.characterBuffer } },
          { binding: 8, resource: sceneTextures.characterColorView },
          { binding: 9, resource: sceneTextures.characterNormalView },
          { binding: 10, resource: sceneTextures.characterMetallicView },
          { binding: 11, resource: sceneTextures.characterRoughnessView },
          { binding: 12, resource: { buffer: sceneBuffers.lineLightBuffer } },
          { binding: 13, resource: sceneTextures.labFloorView },
          { binding: 14, resource: sceneTextures.labWallView },
          { binding: 15, resource: sceneTextures.labCeilingView },
          { binding: 16, resource: { buffer: sceneBuffers.terrainBuffer } },
          { binding: 17, resource: { buffer: sceneBuffers.waterBuffer } },
          { binding: 18, resource: { buffer: reliefBuffer } },
        ];
    }

    function createSceneBindGroup(buffer, reliefBuffer = sceneBuffers.globalReliefBuffer) {
      return device.createBindGroup({layout: sceneBindGroupLayout, entries: sceneBindingEntries(buffer, reliefBuffer)});
    }

    function createProBufferBindGroups(proViews) {
      const groups = {};
      for (const passId of [...ALL_PASS_IDS, ...(progressiveCore ? ['preview'] : []), ...(lazyPrimaryTransmission ? ['transmissionFallback'] : [])]) {
        if (passId === 'glass' && !primaryTransmission) continue;
        const layoutKey = PASS_LAYOUT_KEY[passId];
        const bindings = PRO_BUFFER_BINDINGS[layoutKey];
        groups[passId] = device.createBindGroup({
          layout: proBufferLayouts[layoutKey],
          entries: bindings.map((binding) => ({
            binding,
            resource: proViews[PRO_BUFFER_VIEW_KEYS[binding]],
          })),
        });
      }
      groups.atmosphereDirect = device.createBindGroup({
        layout: proBufferLayouts.atmosphere,
        entries: PRO_BUFFER_BINDINGS.atmosphere.map(binding => ({ binding,
          resource: binding === 9 ? proViews.litColorView : proViews[PRO_BUFFER_VIEW_KEYS[binding]],
        })),
      });
      groups.atmosphereGlass = device.createBindGroup({
        layout: proBufferLayouts.atmosphere,
        entries: PRO_BUFFER_BINDINGS.atmosphere.map(binding => ({ binding,
          resource: binding === 9 ? proViews.fxScratchView : proViews[PRO_BUFFER_VIEW_KEYS[binding]],
        })),
      });
      return groups;
    }

    function createDofOutputBindGroups(proViews) {
      const group = overrides => device.createBindGroup({ layout: proBufferLayouts.finish,
        entries: PRO_BUFFER_BINDINGS.finish.map(binding => ({ binding,
          resource: overrides[binding] || proViews[PRO_BUFFER_VIEW_KEYS[binding]],
        })) });
      return {
        source: group({ 6: proViews.fxScratchView }),
        output: group({ 5: proViews.fxTempView }),
      };
    }
    function createDofReactiveOutputBindGroup(proViews, maskView) {
      if (!maskView) throw TypeError('Reactive mask view required');
      return device.createBindGroup({ layout: layoutForPass('outputResolvedReactive'), entries: [
        ...PRO_BUFFER_BINDINGS.finish.map(binding => ({ binding,
          resource: binding === 5 ? proViews.fxTempView : proViews[PRO_BUFFER_VIEW_KEYS[binding]],
        })), { binding: 8, resource: maskView },
      ] });
    }

    function validateSpecularBypass({ skipGlossy, skipIndirect, skipSpecular }) {
      if (typeof skipSpecular !== 'boolean') throw new TypeError('Specular demand must be boolean');
      if (skipSpecular && (primaryWater || !skipGlossy || !skipIndirect)) {
        throw new Error('Specular bypass requires dry topology and no optional consumers');
      }
    }

    function hasReflectionPasses({ skipGlossy = false, skipIndirect = false, skipSpecular = false } = {}) {
      if (typeof skipGlossy !== 'boolean' || typeof skipIndirect !== 'boolean') throw new TypeError('Reflection demand must be boolean');
      validateSpecularBypass({ skipGlossy, skipIndirect, skipSpecular });
      return reflectionPassOrder.every((passId) => (lazyPrimaryTransmission && passId === 'glass')
        || (skipGlossy && passId === 'glossy')
        || (skipSpecular && passId === 'specular')
        || (skipIndirect && passId === 'indirect') || (passId === 'indirect' && hasIndirectContinuation()) || Boolean(dispatchPipelines()[passId]));
    }

    function hasIndirectContinuation() {
      return !compilationStopped && activeBank === indirectContinuationBank && Boolean(indirectContinuation?.status().ready)
        && (!indirectContinuationPolicy?.reconstruction || indirectContinuationPublished);
    }

    function getDispatchPlan(options = {}) {
      const { skipGlossy = false, skipIndirect = false, skipSpecular = false } = options;
      if (typeof skipGlossy !== 'boolean' || typeof skipIndirect !== 'boolean') throw new TypeError('Reflection demand must be boolean');
      validateSpecularBypass({ skipGlossy, skipIndirect, skipSpecular });
      if (corePreparation && !corePreparation.isReady()) {
        return { passes: ['trace', 'preview', 'output'], atmosphereInput: null };
      }
      const outputPassId = options.outputPassId || 'output';
      const effective = passIds => window.EngineReflectionDemand.foldColorPasses(passIds, { skipGlossy, skipIndirect })
        .map(id => id === 'glass' && !isTransmissionReady() ? 'transmissionFallback' : id)
        .map(id => id === 'atmosphere' && cooperativeAtmosphere && options.clouds === true && pipelines.atmosphereClouds
          ? 'atmosphereClouds' : id);
      if (options.midPassIds) {
        if (skipSpecular) throw new Error('Explicit mid-pass plans cannot bypass specular');
        if (!primaryTransmission && options.midPassIds.includes('glass')) throw new Error('Primary transmission is absent from this scene');
        if (transportGraphs.direct?.manifest.primarySkyDeferred === true && !options.midPassIds.includes('atmosphere')) {
          throw new Error('Dry world primary sky requires the atmosphere pass');
        }
        return { passes: ['trace', 'direct', ...effective(options.midPassIds), outputPassId], atmosphereInput: 'fxTemp' };
      }
      if (skipSpecular && hasReflectionPasses({ skipGlossy, skipIndirect, skipSpecular })) {
        return { passes: ['trace', 'direct', ...effective([...(primaryTransmission ? ['glass'] : []), 'atmosphere']), outputPassId],
          atmosphereInput: primaryTransmission ? 'fxScratch' : 'litColor' };
      }
      if (!skipSpecular && hasReflectionPasses({ skipGlossy, skipIndirect })) {
        return { passes: ['trace', 'direct', ...effective(reflectionPassOrder), outputPassId], atmosphereInput: 'fxTemp' };
      }
      if (worldGeometry && pipelines.atmosphere) {
        return { passes: ['trace', 'direct', ...effective(['atmosphere']), outputPassId], atmosphereInput: 'litColor' };
      }
      return { passes: ['trace', 'direct', 'resolve', outputPassId], atmosphereInput: null };
    }

    function getDispatchOrder(options = {}) { return getDispatchPlan(options).passes; }

    // Admitted regional/point cohorts borrow the unchanged full-ABI clear pair.
    function canUseAerialFieldSource() {
      return !compilationStopped && (activeBank.reliefSourceCapability === 'full'
        || activeBank.reliefSourceCapability === 'regional-v1'
        || activeBank.reliefSourceCapability === 'single-point-v3'
        || activeBank.reliefSourceCapability === 'point-pair-v3-v4');
    }

    if (localEmitterOwner && !corePreparation) {
      beginLocalEmitterFrame({ realFrame: true, ...emitterOff });
      await localEmitterOwner.whenPrepared();
      beginLocalEmitterFrame({ realFrame: true, ...emitterOff });
    }

    return {
      sunLensLayout,
      hasSunLens,
      getPreparationStatus() {
        return Object.freeze({ reliefSourceCapability: activeBank.reliefSourceCapability,
          cloudTransport: activeBank.cloudTransport, stages: activeBank.preparationSnapshot });
      },
      get pipelines() { return emitterPipelineView(); },
      beginLocalEmitterFrame,
      getEffectiveLocalEmitterSnapshot: () => localEmitterSnapshot,
      getLocalEmitterStatus: () => localEmitterOwner?.getStatus() ?? null,
      whenLocalEmitterPrepared: () => localEmitterOwner?.whenPrepared() ?? Promise.resolve(),
      canUseAerialFieldSource,
      async prepareAerialField() {
        requireBankOpen(activeBank);
        if (!worldGeometry || primaryWater || cooperativeAtmosphere || !canUseAerialFieldSource())
          throw Error('Aerial field requires ordinary clear dry-world full source or admitted point source');
        if (!(device.limits?.maxStorageTexturesPerShaderStage >= 7)) throw Error('Aerial field requires seven storage textures');
        const bank = bankFor('full', false);
        await whenCorePrepared();
        await compilePass('aerialFieldProduce', { quiet: true }, bank);
        await compilePass('aerialFieldResolve', { quiet: true }, bank);
        requireBankOpen(bank);
      },
      setAerialFieldEnabled(enabled) {
        if (typeof enabled !== 'boolean') throw TypeError('Aerial field enabled must be boolean');
        requireBankOpen(activeBank);
        const clear = bankFor('full', false).pipelines;
        if (enabled && (!clear.aerialFieldProduce || !clear.aerialFieldResolve || !canUseAerialFieldSource()))
          throw Error('Aerial field is not ready for active source');
        const changed = aerialFieldEnabled !== enabled;
        aerialFieldEnabled = enabled; return changed;
      },
      get aerialFieldEnabled() { return aerialFieldEnabled; },
      getAerialFieldRuntime(view) {
        if (!aerialFieldEnabled || !view || !canUseAerialFieldSource()) return null;
        const clear = bankFor('full', false).pipelines;
        if (!window.EngineAerialFieldPolicy.chooseAerialField({ ...view, enabled: aerialFieldEnabled,
          prepared: Boolean(clear.aerialFieldProduce && clear.aerialFieldResolve) })) return null;
        return { producer: clear.aerialFieldProduce, resolve: clear.aerialFieldResolve,
          producerLayout: aerialFieldLayout('aerialFieldProduce'), resolveLayout: aerialFieldLayout('aerialFieldResolve') };
      },
      getAerialFieldComparisonRuntime() {
        if (!canUseAerialFieldSource() || activeBank.cloudTransport
            || !worldGeometry || primaryWater || cooperativeAtmosphere) return null;
        const clear = bankFor('full', false).pipelines;
        if (!clear.aerialFieldProduce || !clear.aerialFieldResolve) return null;
        return { producer: clear.aerialFieldProduce, resolve: clear.aerialFieldResolve,
          producerLayout: aerialFieldLayout('aerialFieldProduce'), resolveLayout: aerialFieldLayout('aerialFieldResolve') };
      },
      cooperativeAtmosphere,
      get primaryGlassDemandRuntime() { return primaryGlassDemandEnabled ? primaryGlassDemandRuntime : null; },
      setPrimaryGlassDemandEnabled(enabled) {
        if (typeof enabled !== 'boolean' || enabled && !primaryGlassDemandRuntime) throw TypeError('Primary Glass demand is not prepared');
        if (compilationStopped) throw Error('Pro renderer disposed');
        primaryGlassDemandEnabled = enabled;
      },
      primaryGlassDemandWater: primaryWater,
      get cloudTransport() { return activeBank.cloudTransport; },
      get reliefSourceCapability() { return activeBank.reliefSourceCapability; },
      markReliefPublication() { reliefHistoryPending = true; },
      needsReliefRealFrame() { return reliefHistoryPending; },
      consumeReliefPublication(realFrame) {
        if (typeof realFrame !== 'boolean') throw TypeError('Relief publication requires real-frame status');
        if (!reliefHistoryPending) return false;
        if (!realFrame) throw Error('Relief publication requires a real scene packet');
        reliefHistoryPending = false; return true;
      },
      prepareReliefSourceCapability,
      getReliefSourceStatus() {
        const target = reliefRequested ? reliefTarget(reliefRequested) : activeBank;
        const failure = reliefFailures.get(target.reliefSourceCapability);
        const ready = activeBank === target && (reliefRequested !== null || activeBank.reliefSourceCapability === 'full');
        return Object.freeze({ current: activeBank.reliefSourceCapability,
          requested: reliefRequested,
          state: ready ? 'ready' : failure ? 'error' : !reliefRequested ? 'unrequested'
            : reliefBankReady(target) ? 'prepared' : foregroundBlocked() ? 'queued' : 'compiling',
          waitingFor: ready || !reliefRequested ? null : !transmissionObserved ? 'first-transmission-observation'
            : foregroundPreparations.size ? 'active-image' : null,
          preparation: target.preparationSnapshot,
          error: failure ? String(failure.error?.message ?? failure.error) : null });
      },
      setCloudTransportDemand,
      publishCloudTransport,
      getCloudTransportStatus() {
        return Object.freeze({ capable: activeBank.cloudTransport, requested: cloudDemand,
          state: activeBank.cloudTransport ? 'ready' : cloudFailure ? 'error' : cloudReady ? 'prepared'
            : cloudUpgrade ? 'compiling' : 'idle',
          error: cloudFailure ? String(cloudFailure.error?.message ?? cloudFailure.error) : null });
      },
      stopCompilation() {
        compilationStopped = true;
        localEmitterSnapshot = null;
        const emitterStopped = localEmitterOwner?.dispose();
        signal?.removeEventListener('abort', onCompilerAbort);
        compilerAdmission.stop();
        corePreparation?.stop();
        return Promise.allSettled([emitterStopped, skyIndirectPreparation, pointSkyPreparation, indirectContinuationPreparation, corePreparation?.whenIdle(), transmissionPreparation?.close(), transmissionObserverPromise,
          cloudUpgrade, ...reliefUpgrades.values(), compilerAdmission.whenIdle(), ...[...banks.values()].flatMap(bank => Object.values(bank.compilePromises))]);
      },
      afterPrimarySkyViewSubmit(encoder) { closePrimarySkyView(encoder, false); },
      discardPrimarySkyView(encoder) { closePrimarySkyView(encoder, true); },
      disposePrimarySkyView() {
        if (primarySkyEncoder) throw Error('Close the primary sky view frame before disposal');
        primarySkyDisposed = true;
        return primarySkyOwner?.dispose() ?? Promise.resolve();
      },
      requestTransmission(reason) {
        const result = transmissionPreparation?.request(reason) ?? Promise.resolve();
        retainForeground(result); transmissionObserved = true; compilerAdmission.notify(); return result;
      },
      observeTransmission(needed) {
        if (typeof needed !== 'boolean') throw TypeError('Transmission observation must be boolean');
        const result = transmissionPreparation?.observe(needed);
        if (result) retainForeground(result);
        transmissionObserved = true; compilerAdmission.notify(); return result;
      },
      retryTransmission() { return retainForeground(transmissionPreparation?.retry() ?? Promise.resolve()); },
      publishTransmission,
      getTransmissionStatus() {
        const status = transmissionPreparation?.getStatus();
        return status ? Object.freeze({ ...status, ready: isTransmissionReady(), fallbackRequired: !isTransmissionReady() })
          : Object.freeze({ state: 'ready', requestedBy: null, error: null, ready: true, fallbackRequired: false });
      },
      needsTransmissionRealFrame() { return transmissionPreparation?.needsRealFrame() ?? false; },
      isTransmissionReady,
      prepareTransmissionObserver,
      publishCore({ realFrame = true, headlamp = false, lineLights = false } = {}) {
        if (typeof realFrame !== 'boolean') throw TypeError('Core publication requires real-frame status');
        if (!realFrame || !corePreparation || corePreparation.getStatus().state !== 'prepared') return false;
        if (localEmitterOwner) {
          requireBankOpen(activeBank);
          if (corePassOrder.some(id => !activeBank.pipelines[id])) return false;
          const leaves = [...(activeBank.localEmitterSources?.keys() ?? [])].filter(id => activeBank.pipelines[id]);
          if (!leaves.length) return false;
          // Ready OFF handles are published atomically with core, never by a
          // compiler callback. Pending ON variants keep this frame effective-OFF.
          const snapshot = captureLocalEmitterFrame({ realFrame: true, headlamp, lineLights });
          if (!snapshot?.usable) return false;
        }
        return corePreparation.beginFrame();
      },
      requestCoreCompilation() { return corePreparation?.start() ?? Promise.resolve(); },
      getCoreStatus() { return corePreparation?.getStatus() ?? { state: 'ready', error: null }; },
      isCoreReady() { return !corePreparation || corePreparation.isReady(); },
      whenCorePrepared,
      corePassOrder: corePassOrder.slice(),
      reflectionPassOrder: reflectionPassOrder.slice(),
      getDispatchOrder,
      getDispatchPlan,
      compilePass,
      compileReflectionPasses,
      hasReflectionPasses,
      hasGlossyPass: () => Boolean(dispatchPipelines().glossy),
      hasIndirectPass: () => Boolean(dispatchPipelines().indirect || hasIndirectContinuation()),
      canUseIndirectContinuationSource() {
        return !localEmitterDemand && !compilationStopped && worldGeometry && !orbitalGeometry && !primaryWater && !activeBank.cloudTransport
          && (!indirectContinuationBank || activeBank === indirectContinuationBank);
      },
      prepareIndirectContinuation({ bodyRadius, maxFrames = 3, maxTiles = 4096, packInput = null, reconstruction = false } = {}) {
        if (localEmitterDemand) throw TypeError('Local emitter demand does not admit indirect continuation graphs');
        if (compilationStopped) return Promise.reject(Error('Pro renderer disposed'));
        if (!worldGeometry || orbitalGeometry || primaryWater || activeBank.cloudTransport)
          return Promise.reject(Error('Indirect continuation currently requires a clear dry surface-world bank'));
        if (!Number.isFinite(bodyRadius) || bodyRadius <= 0 || !Number.isInteger(maxFrames) || maxFrames < 1 || maxFrames > 8
          || !Number.isInteger(maxTiles) || maxTiles < 1 || maxTiles > 4096)
          return Promise.reject(TypeError('Indirect continuation body radius required'));
        if (packInput !== null && typeof packInput !== 'function') return Promise.reject(TypeError('Trusted sky policy must be a function'));
        if (typeof reconstruction !== 'boolean' || reconstruction && packInput !== null)
          return Promise.reject(TypeError('Reconstruction is a separate explicit indirect technique'));
        if (indirectContinuationPreparation) {
          if (activeBank !== indirectContinuationBank) return Promise.reject(Error('Indirect continuation belongs to another source bank'));
          const p = indirectContinuationPolicy;
          if (p.bodyRadius !== bodyRadius || p.maxFrames !== maxFrames || p.maxTiles !== maxTiles || p.packInput !== packInput || p.reconstruction !== reconstruction)
            return Promise.reject(Error('Indirect continuation already configured'));
          return indirectContinuationPreparation;
        }
        const create = reconstruction ? window.EngineIndirectContinuation?.createReconstructed
          : packInput ? window.EngineIndirectContinuation?.createWithSky : window.EngineIndirectContinuation?.create;
        if (typeof create !== 'function') return Promise.reject(Error('Requested indirect continuation factory unavailable'));
        const bank = activeBank;
        const canonical = buildRayPassWGSL(ray, 'indirect', { maxSpheres, worldGeometry, orbitalGeometry,
          primaryWater, lineLightGeometry, lineLighting, globalRelief, cloudTransport: false, proPrimarySkyMiss,
          globalSupportStep: false, // Continuation-generator input, not a final module.
          reliefSourceCapability: bank.reliefSourceCapability,
          pointSampleFusion: pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'
            && primaryWater === false && bank.cloudTransport === false,
          cooperativeAtmosphere, primarySkyDeferred: cooperativeAtmosphere, pruneStageFunctions: false });
        indirectContinuation = create({device, canonical, packInput,
          selector: window.EngineWgslModuleSelector, sceneLayoutDescriptor,
          indirectLayoutDescriptor: {entries: PRO_BUFFER_LAYOUT_ENTRIES.indirect}, bodyRadius, maxFrames, maxTiles,
          compile: request => compilerAdmission.enqueue(async () => {
            const check = () => {requireBankOpen(bank); request.assertOpen?.();}; check();
            return reportStage(request.label, async () => {
              if (pipelineCache) return pipelineCache.getCompute(device, {code: request.code, entryPoint: request.entryPoint,
                bindGroups: request.bindGroups, assertOpen: check});
              const module = device.createShaderModule({code: request.code, label: request.label});
              await assertShaderClean(module); check();
              return device.createComputePipelineAsync({layout: request.layout, compute: {module, entryPoint: request.entryPoint}, label: request.label});
            });
          }),
        });
        indirectContinuationBank = bank; indirectContinuationPolicy = {bodyRadius, maxFrames, maxTiles, packInput, reconstruction};
        indirectContinuationPreparation = indirectContinuation.prepare(); return indirectContinuationPreparation;
      },
      setIndirectContinuationDemand(requested) {
        if (typeof requested !== 'boolean') throw TypeError('Indirect continuation demand must be boolean');
        if (compilationStopped) throw Error('Pro renderer disposed');
        const changed = indirectContinuationRequested !== requested;
        indirectContinuationRequested = requested;
        return changed; // No compile or route mutation outside the real-frame boundary.
      },
      publishIndirectContinuation() {
        if (compilationStopped || !indirectContinuationPolicy?.reconstruction) return false;
        const target = indirectContinuationRequested && activeBank === indirectContinuationBank
          && Boolean(indirectContinuation?.status().ready);
        if (target === indirectContinuationPublished) return false;
        // Keep the last valid route until its exact replacement exists. The host
        // owns canonical preparation; a settings callback must not start it here.
        if (!target && activeBank === indirectContinuationBank && !pipelines.indirect) return false;
        indirectContinuationPublished = target; return true;
      },
      getIndirectContinuationStatus() {
        const status = indirectContinuation?.status();
        return status ? Object.freeze({...status, ready: hasIndirectContinuation(),
          prepared: Boolean(status.ready), requested: indirectContinuationRequested,
          published: indirectContinuationPublished,
          technique: indirectContinuationPolicy?.reconstruction ? 'reconstructed'
            : indirectContinuationPolicy?.packInput ? 'field' : 'exact'}) : null;
      },
      encodeIndirectContinuation(request) {
        if (!hasIndirectContinuation()) return false;
        const geometry = sceneBuffers.getGeometrySnapshot();
        return indirectContinuation?.encode({...request, geometry,
          sceneEntries: sceneBindingEntries(null, geometry.relief.buffer)}) ?? false;
      },
      ownsAtmosphereShadowMap(owner) { return mappedAtmosphereOwners.has(owner); },
      ownsAtmosphereSolarHistory(owner) { return solarAtmosphereOwners.has(owner); },
      async createAtmosphereSolarHistoryPass({width,height,maxBytes,projectUniforms=false,sceneContent=null}={}) {
        const bank=activeBank;requireBankOpen(bank);
        if(sceneContent!==null&&typeof sceneContent?.pack!=='function')throw TypeError('Prepared RHI scene content key required');
        if(sceneContent&&(!bank.primaryHistorySource||!bank.pipelines.trace))
          throw Error('Tracked solar history requires ready canonical primary source');
        if(typeof projectUniforms!=='boolean'||projectUniforms&&(!dryWaterSource||!bank.primaryHistorySource||!bank.pipelines.trace))
          throw Error('Solar uniform projection requires ready dry primary source');
        if(!worldGeometry||primaryWater||cooperativeAtmosphere||bank.cloudTransport
          ||!bank.pipelines.atmosphere||!bank.atmosphereShadowSource)
          throw Error('Solar history requires ready ordinary dry cloudless world');
        if(typeof window.EngineAtmosphereSolarHistory?.create!=='function')throw Error('Solar history owner module required');
        return compilerAdmission.enqueue(async()=>{
          requireBankOpen(bank);
          const primaryPipeline=bank.pipelines.trace,primarySource=bank.primaryHistorySource;
          const requirePrimary=()=>{
            requireBankOpen(bank);if(activeBank!==bank)throw Error('Solar history source bank changed');
            if(sceneContent&&(bank.pipelines.trace!==primaryPipeline||bank.primaryHistorySource!==primarySource))
              throw Error('Solar history canonical primary source changed');
          };
          const projection=projectUniforms?window.EngineAtmosphereSolarHistory.createUniformProjection([
            {source:bank.primaryHistorySource,roots:['traceMain']},
            {source:bank.atmosphereShadowSource,roots:['atmosphereMain']},
          ],window.EngineWgslModuleSelector):null;
          const owner=await reportStage('Atmosphere solar history',()=>window.EngineAtmosphereSolarHistory.create(device,{
            source:bank.atmosphereShadowSource,selector:window.EngineWgslModuleSelector,
            sceneLayout:sceneBindGroupLayout,atmosphereLayout:layoutForPass('atmosphere'),width,height,maxBytes}));
          try{requirePrimary();}
          catch(error){
            try{await owner.dispose();}catch(retirementError){
              const combined=new AggregateError([error,retirementError],'Solar bank retirement failed');
              combined.retire=()=>owner.dispose();throw combined;
            }
            throw error;
          }
          const prepared={...owner,...(sceneContent?{tracksSceneContent:true}:{}),uniformProjection:projection?Object.freeze({wordCount:projection.wordCount,words:projection.words}):null,
            isSourceCurrent(){try{requirePrimary();return true;}catch{return false;}},
            isSceneContentReady(){
              if(!this.isSourceCurrent())return false;
              return sceneContent?.isReady?sceneContent.isReady():true;
            },
            packFingerprint(sceneKey,uniforms){
              requirePrimary();
              return window.EngineAtmosphereSolarHistory.packFingerprint(sceneContent?sceneContent.pack(sceneKey):sceneKey,projection?projection.pack(uniforms):uniforms);
            },encode(encoder,options){
            requirePrimary();
            return owner.encode(encoder,options);
          }};
          if(sceneContent)Object.defineProperty(prepared,'tracksSceneContent',{value:true,writable:false,configurable:false});
          solarAtmosphereOwners.add(prepared);return prepared;
        },{isBackground:()=>false});
      },
      async createAtmosphereShadowMapPass() {
        const bank=activeBank;requireBankOpen(bank);
        if(!worldGeometry||primaryWater||cooperativeAtmosphere||bank.cloudTransport
          ||!bank.pipelines.atmosphere||!bank.atmosphereShadowSource)
          throw Error('Mapped atmosphere requires ready ordinary dry cloudless world');
        if(typeof window.EngineAtmosphereShadowMap?.create!=='function')throw Error('Atmosphere shadow owner module required');
        return compilerAdmission.enqueue(async()=>{
          requireBankOpen(bank);
          const owner=await reportStage('Atmosphere shadow map',()=>window.EngineAtmosphereShadowMap.create(device,{
            source:bank.atmosphereShadowSource,selector:window.EngineWgslModuleSelector,
            sceneLayout:sceneBindGroupLayout,atmosphereLayout:layoutForPass('atmosphere')}));
          try{requireBankOpen(bank);if(activeBank!==bank)throw Error('Atmosphere shadow source bank changed');}
          catch(error){await owner.dispose();throw error;}
          const prepared={...owner,encode(encoder,options){
            requireBankOpen(bank);if(activeBank!==bank)throw Error('Atmosphere shadow source bank changed');
            return owner.encode(encoder,options);
          }};
          mappedAtmosphereOwners.add(prepared);return prepared;
        },{isBackground:()=>false});
      },
      prepareSkyIndirect(qualification) {
        if (localEmitterDemand) throw TypeError('Local emitter demand does not admit sky indirect graphs');
        if (compilationStopped) return Promise.reject(Error('Pro renderer disposed'));
        if (!worldGeometry || globalRelief || cloudTransport)
          return Promise.reject(Error('Sky indirect qualification excludes relief/cloud capabilities'));
        if (skyIndirectPreparation) return skyIndirectPreparation;
        const canonical=buildRayPassWGSL(ray,'indirect',{maxSpheres,worldGeometry,orbitalGeometry,
          primaryWater,lineLightGeometry,lineLighting,globalRelief:false,cloudTransport:false,pruneStageFunctions:false});
        const selector=window.EngineWgslModuleSelector;
        skyIndirect=window.EngineSkyIndirect.create({device,canonical,qualification,
          capabilities:{worldGeometry:true,globalRelief:false,cloudTransport:false},
          sceneLayout:sceneBindGroupLayout,indirectLayout:layoutForPass('indirect'),
          selectStageModuleSource:selector.selectStageModuleSource,functionRange:selector.functionRange,
          compile:request=>compilerAdmission.enqueue(async()=>{
            requireBankOpen(activeBank);
            return reportStage(request.label,async()=>{
              if (pipelineCache) return pipelineCache.getCompute(device,{code:request.code,entryPoint:request.entryPoint,
                bindGroups:request.entryPoint==='bakeHouseSkyField' ? window.EngineSkyIndirect.bakeBindGroups()
                  : [sceneLayoutDescriptor,{entries:PRO_BUFFER_LAYOUT_ENTRIES.indirect},window.EngineSkyIndirect.inputLayout()],
                assertOpen:()=>requireBankOpen(activeBank)});
              const module=device.createShaderModule({code:request.code,label:request.label});
              await assertShaderClean(module);requireBankOpen(activeBank);
              return device.createComputePipelineAsync({layout:request.layout,
                compute:{module,entryPoint:request.entryPoint},label:request.label});
            });
          }),
        });
        skyIndirectPreparation=skyIndirect.prepare();return skyIndirectPreparation;
      },
      encodeSkyIndirect(request) {
        if(compilationStopped||activeBank.cloudTransport||activeBank.reliefSourceCapability!=='full')return false;
        return skyIndirect?.encode(request)??false;
      },
      preparePointSkyIndirect({ packInput, bodyRadius, maxResources = 3 } = {}) {
        if (localEmitterDemand) throw TypeError('Local emitter demand does not admit point sky indirect graphs');
        if (compilationStopped) return Promise.reject(Error('Pro renderer disposed'));
        if (!worldGeometry || activeBank.cloudTransport)
          return Promise.reject(Error('Point sky indirect requires a clear world bank'));
        if (typeof packInput !== 'function' || !Number.isFinite(bodyRadius) || bodyRadius <= 0)
          return Promise.reject(TypeError('Explicit point sky admission policy and body radius required'));
        if (pointSkyPreparation) {
          if (pointSkyPolicy.packInput !== packInput || pointSkyPolicy.bodyRadius !== bodyRadius || pointSkyPolicy.maxResources !== maxResources)
            return Promise.reject(Error('Point sky admission policy already prepared'));
          return pointSkyPreparation;
        }
        const bank = activeBank;
        const canonical = buildRayPassWGSL(ray, 'indirect', { maxSpheres, worldGeometry, orbitalGeometry,
          primaryWater, lineLightGeometry, lineLighting, globalRelief, cloudTransport: false, proPrimarySkyMiss,
          globalSupportStep: false, // Continuation-generator input, not a final module.
          reliefSourceCapability: bank.reliefSourceCapability,
          pointSampleFusion: pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'
            && primaryWater === false && bank.cloudTransport === false,
          cooperativeAtmosphere, primarySkyDeferred: cooperativeAtmosphere, pruneStageFunctions: false });
        pointSkyIndirect = window.EnginePointSkyIndirect.create({ device, canonical,
          selector: window.EngineWgslModuleSelector, packInput, bodyRadius, maxResources,
          sceneLayout: sceneBindGroupLayout, sceneLayoutDescriptor,
          indirectLayout: layoutForPass('indirect'), indirectLayoutDescriptor: { entries: PRO_BUFFER_LAYOUT_ENTRIES.indirect },
          compile: request => compilerAdmission.enqueue(async () => {
            const requirePointOpen = () => { requireBankOpen(bank); request.assertOpen?.(); };
            requirePointOpen();
            return reportStage(request.label, async () => {
              if (pipelineCache) return pipelineCache.getCompute(device, { code: request.code, entryPoint: request.entryPoint,
                bindGroups: request.bindGroups, assertOpen: requirePointOpen });
              const module = device.createShaderModule({ code: request.code, label: request.label });
              await assertShaderClean(module); requirePointOpen();
              return device.createComputePipelineAsync({ layout: request.layout,
                compute: { module, entryPoint: request.entryPoint }, label: request.label });
            });
          }),
        });
        pointSkyBank = bank; pointSkyPolicy = { packInput, bodyRadius, maxResources };
        pointSkyPreparation = pointSkyIndirect.prepare(); return pointSkyPreparation;
      },
      encodePointSkyIndirect(request) {
        if (compilationStopped || activeBank !== pointSkyBank || activeBank.cloudTransport) return false;
        return pointSkyIndirect?.encode(request) ?? false;
      },
      getPointSkyIndirectStatus(){return pointSkyIndirect?.status()??null;},
      afterSkyIndirectSubmit(encoder){return settleSkyOwners(owner => owner.afterSubmit(encoder));},
      discardSkyIndirect(encoder){
        const errors = [];
        for (const owner of [skyIndirect, pointSkyIndirect, indirectContinuation]) try { owner?.discard(encoder); } catch (error) { errors.push(error); }
        if (errors.length) throw new AggregateError(errors, 'Sky indirect discard failed');
      },
      disposeSkyIndirect(){return settleSkyOwners(owner => owner.dispose());},
      getSkyIndirectStatus(){return skyIndirect?.status()??null;},
      async ensureOutputDof() {
        return foregroundScope(async () => {
          if (corePreparation) await corePreparation.whenPrepared();
          return compilePass('outputDof');
        });
      },
      hasOutputDof() {
        return Boolean(pipelines.outputDof);
      },
      createSceneBindGroup,
      createProBufferBindGroups,
      createDofOutputBindGroups,
      createDofReactiveOutputBindGroup,
      createOpticalViewResources(options) {
        signal?.throwIfAborted();
        if (compilationStopped) throw Error('Pro renderer disposed');
        if (worldGeometry || primaryWater || primaryTransmission || cloudTransport || proPrimarySkyMiss)
          throw Error('Optical view currently requires an explicit dry Lab bank');
        const { width, height, capacity, maxBytes, maxInFlightFrames, features, saveSource } = options;
        return window.EngineOpticalView.create({ root: window, device, sceneLayout: sceneBindGroupLayout,
          params: { maxSpheres, worldGeometry: false, primaryWater: false, cloudTransport: false,
            primarySkyDeferred: false, lineLightGeometry, lineLighting },
          width, height, capacity, maxBytes, maxInFlightFrames, features, saveSource,
          admitCompile: work => foregroundScope(() => compilerAdmission.enqueue(work, { isBackground: () => false })) });
      },
      admitDofCompile(work) {
        if (typeof work !== 'function') throw TypeError('DOF compiler work required');
        return foregroundScope(() => compilerAdmission.enqueue(work, { isBackground: () => false }));
      },
      prepareDofRadiance(wanted = () => true, { reactive = false } = {}) {
        if (typeof reactive !== 'boolean') throw TypeError('DOF reactive preparation must be boolean');
        return foregroundScope(async () => {
          if (!wanted()) return;
          await compilePass('outputRadiance');
          if (!wanted()) return;
          await compilePass(reactive ? 'outputResolvedReactive' : 'outputResolved');
          if (reactive && wanted()) await compilePass('focusMetadata');
        });
      },
      hasDofRadiance({ reactive = false } = {}) {
        return Boolean(pipelines.outputRadiance && pipelines[reactive ? 'outputResolvedReactive' : 'outputResolved'] &&
          (!reactive || pipelines.focusMetadata));
      },
      createDirectTransportResources(targetWidth, targetHeight) {
        const plan = directTransportPlan();
        const canonical = window.EngineWebGPUGlassTransport.createWebGPUTransport({ device, layouts: transportLayouts,
          stages: plan.stages, label: 'direct',
          ...(plan.dispatchRules ? {resolveDispatchDepths:mode=>window.EngineDirectQueryComposer.resolveQueryDispatchDepths(plan.dispatchRules,mode)} : {}),
          ...(plan.demandRules ? {optionalStageIds:plan.demandRules.optionalStageIds,
            resolveDispatchMask:demand=>window.EngineDirectQueryComposer.resolveQueryDispatchMask(plan.demandRules,demand)} : {}),
          recordStride: plan.recordStride, targetWidth, targetHeight });
        if (!primarySkyViewState) return canonical;
        let disposed = false;
        return {...canonical,
          beginFrame(...args) {
            if (disposed) throw Error('Direct resources disposed');
            return canonical.beginFrame(...args);
          },
          dispose() { if (!disposed) { disposed = true; canonical.dispose(); } },
          encode(encoder, viewPipelines, scene, effects, width, height, slot, options) {
            if (disposed) throw Error('Direct resources disposed');
            if (viewPipelines?.directPrepare !== activeBank.pipelines.directPrepare)
              throw Error('Primary sky view DirectPrepare does not match active bank');
            const group = preparePrimarySkyView(encoder, scene, slot);
            const preparePipeline = activeBank.pipelines.directPrepare;
            const proxy = new Proxy(encoder, {get(target, key) {
              if (key === 'beginComputePass') return (...args) => {
                const pass = target.beginComputePass(...args);
                return new Proxy(pass, {get(object, method) {
                  if (method === 'setPipeline') return pipeline => {
                    object.setPipeline(pipeline);
                    if (pipeline === preparePipeline) object.setBindGroup(3, group);
                  };
                  const value = Reflect.get(object, method, object);
                  return typeof value === 'function' ? value.bind(object) : value;
                }});
              };
              const value = Reflect.get(target, key, target);
              return typeof value === 'function' ? value.bind(target) : value;
            }});
            return canonical.encode(proxy, viewPipelines, scene, effects, width, height, slot, options);
          },
        };
      },
      getDirectTransportPlanKey() { return directTransportPlan().key; },
      createGlassTransportResources(targetWidth, targetHeight) {
        if (!transportGraphs.glass || !pipelines.glass) throw new Error('Glass transport pipelines not ready');
        return window.EngineWebGPUGlassTransport.createWebGPUGlassTransport({ device, layouts: transportLayouts,
          stages: transports.glass.stages,
          recordStride: transportGraphs.glass.manifest.bytesPerPixel, targetWidth, targetHeight });
      },
      createSpecularTransportResources(targetWidth, targetHeight) {
        if (!transportGraphs.specular || !pipelines.specular) throw new Error('Specular transport pipelines not ready');
        return window.EngineWebGPUGlassTransport.createWebGPUTransport({ device, layouts: transportLayouts,
          stages: specularStages, label: 'specular',
          recordStride: transportGraphs.specular.manifest.bytesPerPixel, targetWidth, targetHeight });
      },
      createGlossyTransportResources(targetWidth, targetHeight) {
        if (!transportGraphs.glossy || !pipelines.glossy) throw new Error('Glossy transport pipelines not ready');
        return window.EngineWebGPUGlassTransport.createWebGPUTransport({ device, layouts: transportLayouts,
          stages: GLOSSY_TRANSPORT_STAGES, label: 'glossy',
          recordStride: transportGraphs.glossy.manifest.bytesPerPixel, targetWidth, targetHeight });
      },
    };
  }

  function getProResourceContracts() {
    // Detached data only; consumers cannot mutate the live RHI tables.
    return JSON.parse(JSON.stringify({
      schemaVersion: 1,
      sceneGroup: 0,
      targetGroup: 1,
      sceneLayout: sceneBindGroupLayoutEntries(COMPUTE),
      passLayouts: PASS_LAYOUT_KEY,
      layouts: PRO_BUFFER_LAYOUT_ENTRIES,
      bindings: PRO_BUFFER_BINDINGS,
      viewKeys: PRO_BUFFER_VIEW_KEYS,
    }));
  }
  window.EngineWebGPUProPipelines = { createWebGPUProRenderPipelines, getProResourceContracts };
})();
