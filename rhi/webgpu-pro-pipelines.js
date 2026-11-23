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

  // One-shot CPU snapshot of active-bank leaf preparation. Separate from relief
  // target preparation; never includes WGSL, URLs or console/raw logs.
  const ACTIVE_PIPELINE_PREP_MAX_ROWS = 32;
  const ACTIVE_PIPELINE_PREP_ID_MAX = 80;
  const ACTIVE_PIPELINE_PREP_TERMINAL = new Set(['ready', 'error', 'cancelled']);
  function clipActivePipelinePrepToken(value, max = ACTIVE_PIPELINE_PREP_ID_MAX) {
    return typeof value === 'string' ? value.replace(/[\r\n\t]/g, ' ').slice(0, max) : null;
  }
  function finiteActivePipelinePrepMs(value) {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  function snapshotActivePipelinePreparation(records, {
    nowMs, stageDistinction, ownerFor, maxRows = ACTIVE_PIPELINE_PREP_MAX_ROWS,
  } = {}) {
    const now = Number.isFinite(nowMs) ? nowMs : 0;
    const distinction = stageDistinction === 'shader-then-pipeline' ? 'shader-then-pipeline' : 'combined-cache';
    const view = (record) => {
      const state = record?.state;
      if (state !== 'queued' && state !== 'preparing' && !ACTIVE_PIPELINE_PREP_TERMINAL.has(state)) return null;
      const id = clipActivePipelinePrepToken(record.id);
      if (!id) return null;
      const queuedAt = finiteActivePipelinePrepMs(record.queuedAt);
      const startedAt = finiteActivePipelinePrepMs(record.startedAt);
      const finishedAt = finiteActivePipelinePrepMs(record.finishedAt);
      let elapsedMs = null;
      if (state === 'queued' && queuedAt != null) elapsedMs = Math.max(0, now - queuedAt);
      else if (state === 'preparing' && startedAt != null) elapsedMs = Math.max(0, now - startedAt);
      else if (ACTIVE_PIPELINE_PREP_TERMINAL.has(state)) {
        elapsedMs = finiteActivePipelinePrepMs(record.durationMs);
        if (elapsedMs == null && queuedAt != null && finishedAt != null) elapsedMs = Math.max(0, finishedAt - queuedAt);
      }
      const ownerRaw = typeof ownerFor === 'function' ? ownerFor(id, record) : null;
      return Object.freeze({
        id,
        label: clipActivePipelinePrepToken(record.label),
        state,
        owner: clipActivePipelinePrepToken(ownerRaw),
        queuedAt, startedAt, finishedAt,
        queueMs: finiteActivePipelinePrepMs(record.queueMs),
        preparationMs: finiteActivePipelinePrepMs(record.preparationMs),
        durationMs: finiteActivePipelinePrepMs(record.durationMs),
        elapsedMs,
      });
    };
    const queued = [], preparing = [], terminal = [];
    for (const record of Array.isArray(records) ? records : []) {
      const row = view(record);
      if (!row) continue;
      if (row.state === 'queued') queued.push(row);
      else if (row.state === 'preparing') preparing.push(row);
      else terminal.push(row);
    }
    const trim = list => Object.freeze(list.slice(0, Math.max(0, maxRows | 0)));
    const active = preparing[0] || null;
    return Object.freeze({
      format: 'air-active-pipeline-preparation/v1',
      scope: 'active bank leaf preparation only; not getReliefSourceStatus target preparation',
      stageDistinction: distinction,
      capturedAtMs: now,
      activeLeafId: active?.id ?? null,
      activeLeafOwner: active?.owner ?? null,
      queued: trim(queued),
      preparing: trim(preparing),
      terminal: trim(terminal),
    });
  }

  async function createWebGPUProRenderPipelines(device, options) {
    const pipelineCache = options.pipelineCache ?? null;
    const { atmosphereQueryBudget = 0 } = options;
    if (!Number.isFinite(atmosphereQueryBudget) || atmosphereQueryBudget < 0 || atmosphereQueryBudget > 1e-4)
      throw TypeError('Atmosphere query budget must be in 0..1e-4');
    const pointSampleFusion = options.pointSampleFusion !== false;
    const { globalSupportStep = true } = options;
    if (typeof globalSupportStep !== 'boolean') throw TypeError('globalSupportStep must be boolean');
    const { maxSpheres, sceneBuffers, sceneTextures, onStage, signal, primaryTransmission = true, primaryWater = true, worldGeometry = true, orbitalGeometry = true, lineLighting = true, glassSkyStage = false, globalRelief = false, cooperativeAtmosphere = false, cloudTransport = true } = options;
    const { proPrimarySkyMiss = worldGeometry === true && cooperativeAtmosphere === false } = options;
    const { reliefDirectionalBounds = globalRelief && worldGeometry && !primaryWater } = options;
    const { solarParentDirectionalBounds = reliefDirectionalBounds && !primaryWater } = options;
    const { primaryGlassDemand = false } = options;
    const { progressiveCore = false } = options;
    const { lazyPrimaryTransmission = false } = options;
    const { sunLensTransmission = false } = options;
    const { rocketDirectMethod3 = false } = options;
    const { rocketDirectMethod3InitialMethod = undefined } = options;
    if (typeof rocketDirectMethod3 !== 'boolean') throw TypeError('rocketDirectMethod3 must be boolean');
    if (rocketDirectMethod3InitialMethod !== undefined
        && (typeof rocketDirectMethod3InitialMethod !== 'number'
          || !Number.isFinite(rocketDirectMethod3InitialMethod))) {
      throw TypeError('rocketDirectMethod3InitialMethod must be a finite number when provided');
    }
    if (rocketDirectMethod3 && typeof window.EngineDirectLocalShadowMethod3?.specialize !== 'function') {
      throw Error('Direct LOCAL method3 transform module required');
    }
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
      proBufferLayouts[layoutKey] = device.createBindGroupLayout({
        entries: PRO_BUFFER_LAYOUT_ENTRIES[layoutKey],
      });
    }

    const bankKey = (capability, enabled) => `${capability}/${enabled ? 'clouds' : 'clear'}`;
    const makeBank = (enabled, capability = reliefSourceCapability) => ({ reliefSourceCapability: capability,
      cloudTransport: enabled, pipelines: {}, compilePromises: {}, transportGraphs: {}, compilePriorities: new Map(),
      preparationRecords: new Map(), preparationSnapshot: Object.freeze([]), paused: false,
      // QA assembled-WGSL identity only; never a GPU binary digest.
      atmosphereAssembledWgsl: null });
    const banks = new Map();
    const bankFor = (capability, enabled) => {
      const key = bankKey(capability, enabled);
      if (!banks.has(key)) banks.set(key, makeBank(enabled, capability));
      return banks.get(key);
    };
    let activeBank = bankFor(reliefSourceCapability, cloudTransport);
    let { pipelines, transportGraphs } = activeBank;
    // Opt-in QA only (`gpuTimingCorrelation=1` via RHI). Async SHA-256 of exact
    // atmosphere WGSL at module/cache boundary; never blocks compile/render.
    const qaAtmosphereAssembledWgslDigest = options.qaAtmosphereAssembledWgslDigest === true;
    const retireAtmosphereAssembledWgsl = (bank) => {
      const prior = bank?.atmosphereAssembledWgsl;
      if (prior) prior.retired = true;
      if (bank) bank.atmosphereAssembledWgsl = null;
    };
    const scheduleAtmosphereAssembledWgslDigest = (bank, code) => {
      if (!qaAtmosphereAssembledWgslDigest || typeof code !== 'string' || !code) return;
      retireAtmosphereAssembledWgsl(bank);
      const witness = { sha256: null, bytes: 0, retired: false };
      bank.atmosphereAssembledWgsl = witness;
      try {
        const subtle = globalThis.crypto?.subtle;
        if (!subtle || typeof TextEncoder !== 'function') return;
        const encoded = new TextEncoder().encode(code);
        witness.bytes = encoded.byteLength;
        Promise.resolve(subtle.digest('SHA-256', encoded)).then((buf) => {
          // Bank-scoped: late completion must not attach to a newer witness/bank.
          if (witness.retired || bank.atmosphereAssembledWgsl !== witness) return;
          const bytes = new Uint8Array(buf);
          let hex = '';
          for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
          witness.sha256 = hex;
        }).catch(() => { /* pending stays unknown */ });
      } catch (_) { /* missing WebCrypto → digest remains unknown */ }
    };
    const getAtmosphereAssembledWgslSha256 = () => {
      if (!qaAtmosphereAssembledWgslDigest) return null;
      // Only the active drawn ready bank; never substitute another bank's digest.
      if (!activeBank.pipelines.atmosphere) return null;
      const witness = activeBank.atmosphereAssembledWgsl;
      if (!witness || witness.retired) return null;
      return typeof witness.sha256 === 'string' && /^[0-9a-f]{64}$/.test(witness.sha256)
        ? witness.sha256
        : null;
    };
    let compilationStopped = false;
    const foregroundPreparations = new Set();
    let transmissionObserved = !lazyPrimaryTransmission;
    const foregroundBlocked = () => !transmissionObserved || foregroundPreparations.size > 0;
    const compilerAdmission = createCompilerAdmission({
      canStartBackground: () => !foregroundBlocked(),
      assertOpen() { signal?.throwIfAborted(); if (compilationStopped) throw Error('Pro renderer disposed'); },
    });
    const onCompilerAbort = () => compilerAdmission.stop();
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
    // Opt-in Direct LOCAL method3: specialized-first when authored method is exact 3.
    // Generic Direct compiles lazily on method switch or specialize failure only.
    const method3Api = () => window.EngineDirectLocalShadowMethod3;
    const method3Canonical = { source: null, bankKey: null };
    const method3Profile = (bank = activeBank) => Object.freeze({
      optedIn: rocketDirectMethod3,
      primaryWater,
      lineLighting,
      cloudTransport: bank.cloudTransport,
      reliefSourceCapability: bank.reliefSourceCapability,
      cooperativeAtmosphere,
      glassSkyStage,
      worldGeometry,
      orbitalGeometry,
      globalRelief,
    });
    const currentBankKey = (bank = activeBank) => bankKey(bank.reliefSourceCapability, bank.cloudTransport);
    let method3Owner = null;
    let method3PublishedKey = null;
    let method3RequestedMethod = undefined;
    let method3EffectiveMethod = undefined;
    let method3KeepPlaying = false;
    let method3LastPublication = null;
    let method3LastLoggedTransitionKey = null;
    // Epoch invalidates in-flight lazy generic / readmit completions across bank publish/rollback.
    let method3Epoch = 0;
    let method3ReliefSnapshot = null;
    let method3GenericJob = null;
    let method3ReadmitJob = null;
    function snapshotMethod3PublicationState() {
      return {
        source: method3Canonical.source,
        bankKey: method3Canonical.bankKey,
        publishedKey: method3PublishedKey,
        requestedMethod: method3RequestedMethod,
        effectiveMethod: method3EffectiveMethod,
        keepPlaying: method3KeepPlaying,
        lastPublication: method3LastPublication,
      };
    }
    function clearMethod3PublicationState() {
      method3Epoch += 1;
      // Drop coalesce handles so a later eligible bank can schedule; in-flight
      // completions still self-reject via epoch/bank ownership checks.
      method3ReadmitJob = null;
      method3GenericJob = null;
      method3Canonical.source = null;
      method3Canonical.bankKey = null;
      method3PublishedKey = null;
      method3EffectiveMethod = undefined;
      method3KeepPlaying = false;
      method3LastPublication = null;
    }
    function restoreMethod3PublicationState(snapshot) {
      method3Epoch += 1;
      if (!snapshot) {
        method3Canonical.source = null;
        method3Canonical.bankKey = null;
        method3PublishedKey = null;
        method3EffectiveMethod = undefined;
        method3KeepPlaying = false;
        method3LastPublication = null;
        return;
      }
      method3Canonical.source = snapshot.source;
      method3Canonical.bankKey = snapshot.bankKey;
      method3PublishedKey = snapshot.publishedKey;
      method3RequestedMethod = snapshot.requestedMethod;
      method3EffectiveMethod = snapshot.effectiveMethod;
      method3KeepPlaying = snapshot.keepPlaying === true;
      method3LastPublication = snapshot.lastPublication;
    }
    function method3OwnsActiveBank() {
      return rocketDirectMethod3OwnerOwnsBank({
        canonicalBankKey: method3Canonical.bankKey,
        activeBankKey: currentBankKey(activeBank),
      });
    }
    if (rocketDirectMethod3) {
      method3Owner = method3Api().createSpecializedFirstOwner({
        optedIn: true,
        getProfile: () => method3Profile(activeBank),
        async specializeSource(canonical) {
          const api = method3Api();
          return api.specialize(canonical, {
            method: 3,
            variant: api.METHOD3_VARIANT,
            admitted: true,
            selector: window.EngineWgslModuleSelector,
            ray,
            entryPoint: transports.direct.entry,
          });
        },
        async compilePipeline() {
          throw new Error('Production Direct method3 owner adopts live pipelines; use adoptPipeline');
        },
        isOpen: () => !compilationStopped && !signal?.aborted,
      });
      if (rocketDirectMethod3InitialMethod !== undefined) {
        method3Owner.setInitialAuthoredMethod(rocketDirectMethod3InitialMethod);
      }
    }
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
      direct: { stages: DIRECT_TRANSPORT_STAGES, build: buildDirectTransportWGSL, entry: 'directMain' },
      glass: { stages: glassStages, build: buildGlassTransportWGSL, entry: 'glassMain' },
      specular: { stages: specularStages, build: buildSpecularTransportWGSL, entry: 'specularMain' },
      glossy: { stages: GLOSSY_TRANSPORT_STAGES, build: buildGlossyTransportWGSL, entry: 'glossyMain' },
    };
    const stageOwner = passId => Object.entries(transports).find(([, transport]) => transport.stages.some(stage => stage.id === passId));
    const transportGraph = (id, bank = activeBank) => {
      const { transportGraphs } = bank;
      if (transportGraphs[id]) return transportGraphs[id];
      const graph = transports[id].build(ray, { maxSpheres, worldGeometry, orbitalGeometry, primaryWater, lineLighting, glassSkyStage, globalRelief, cooperativeAtmosphere, cloudTransport: bank.cloudTransport, proPrimarySkyMiss, reliefDirectionalBounds,
        solarParentDirectionalBounds: solarParentDirectionalBounds && bank.cloudTransport === false,
        reliefSourceCapability: bank.reliefSourceCapability,
        globalSupportStep: globalSupportStep && pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'
          && primaryWater === false && bank.cloudTransport === false,
        pointSampleFusion: pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'
          && primaryWater === false && bank.cloudTransport === false });
      if (Object.keys(graph.files).join() !== transports[id].stages.map(stage => stage.file).join()) {
        throw new Error(`${id} shader graph does not match its dispatch stages`);
      }
      for (const other of banks.values()) {
        if (other.transportGraphs[id] && other.transportGraphs[id].manifest.bytesPerPixel !== graph.manifest.bytesPerPixel) {
          throw new Error(`${id} cloud variant changed transport storage stride`);
        }
      }
      return transportGraphs[id] = graph;
    };
    const transportLayoutDescriptors = Object.fromEntries(['write', 'read'].map(key => [key, { entries: [
      { binding: 0, visibility: COMPUTE, buffer: { type: key === 'read' ? 'read-only-storage' : 'storage' } },
      { binding: 1, visibility: COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 } },
    ] }]));
    const transportLayouts = Object.fromEntries(Object.entries(transportLayoutDescriptors)
      .map(([key, descriptor]) => [key, device.createBindGroupLayout(descriptor)]));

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
      return proBufferLayouts[PASS_LAYOUT_KEY[passId] || PASS_LAYOUT_KEY[owner] || owner];
    }

    function ensurePipelineLayout(passId) {
      if (!pipelineLayouts[passId]) {
        const owner = stageOwner(passId);
        const stage = owner?.[1].stages.find(stage => stage.id === passId);
        pipelineLayouts[passId] = device.createPipelineLayout({
          bindGroupLayouts: [sceneBindGroupLayout, layoutForPass(passId), ...(
            stage ? [transportLayouts[stage.readonly ? 'read' : 'write']] : hasSunLens(passId)?[sunLensLayout]:[])],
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
      if (AERIAL_FIELD_ENTRIES[passId]) return [sceneLayoutDescriptor, { entries: AERIAL_FIELD_ENTRIES[passId] }];
      const owner = stageOwner(passId);
      const stage = owner?.[1].stages.find(stage => stage.id === passId);
      const key = PASS_LAYOUT_KEY[passId] || PASS_LAYOUT_KEY[owner?.[0]] || owner?.[0];
      return [sceneLayoutDescriptor, { entries: PRO_BUFFER_LAYOUT_ENTRIES[key] },
        ...(stage ? [transportLayoutDescriptors[stage.readonly ? 'read' : 'write']] : hasSunLens(passId)?[sunLensDescriptor]:[])];
    }

    async function compilePass(passId, options = {}, bank = activeBank) {
      options.assertWanted?.();
      requireBankOpen(bank);
      const { pipelines, compilePromises } = bank;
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
          for (const stage of transports[passId].stages) await compilePass(stage.id,
            { ...options, foregroundFamily: priority }, bank);
          pipelines[passId] = pipelines[transports[passId].stages.at(-1).id];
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
        const owner = stageOwner(passId);
        const stage = owner?.[1].stages.find(stage => stage.id === passId);
        const effectivePass = passId === 'atmosphereClouds' ? 'atmosphere' : passId;
        const fieldStage = Boolean(AERIAL_FIELD_ENTRIES[passId]);
        if (fieldStage && !bank.aerialFieldGraph) {
          if (bank.cloudTransport || bank.reliefSourceCapability !== 'full') throw Error('Aerial field source requires full clear bank');
          const source = buildRayPassWGSL(ray, 'atmosphere', { maxSpheres, worldGeometry: true, orbitalGeometry,
            primaryWater: false, lineLighting, globalRelief, cloudTransport: false,
            primarySkyDeferred: false, pruneStageFunctions: false });
          const graph = window.EngineAerialField.build(source);
          const select = window.EngineWgslModuleSelector.selectStageModuleSource;
          bank.aerialFieldGraph = { aerialFieldProduce: select(graph.producer, 'aerialFieldMain'),
            aerialFieldResolve: select(graph.resolve, PASSES.atmosphere.entryPoints.compute) };
        }
        let code = fieldStage ? bank.aerialFieldGraph[passId] : stage ? transportGraph(owner[0], bank).files[stage.file] : buildRayPassWGSL(ray, effectivePass, {
          maxSpheres, worldGeometry, orbitalGeometry, primaryWater, lineLighting, globalRelief, cloudTransport: bank.cloudTransport, proPrimarySkyMiss,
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
        let method3Kind = null;
        // Inactive point-pair/cloud Direct compiles must not overwrite the active
        // bank's canonical source or specialized-first owner receipts.
        if (passId === 'directLighting' && method3Owner && bank === activeBank) {
          method3Canonical.source = code;
          method3Canonical.bankKey = currentBankKey(bank);
          if (method3Owner.shouldSpecializeBootstrap()) {
            try {
              const api = method3Api();
              const result = api.specialize(code, {
                method: 3,
                variant: api.METHOD3_VARIANT,
                admitted: true,
                selector: window.EngineWgslModuleSelector,
                ray,
                entryPoint: transports.direct.entry,
              });
              if (result.status !== 'specialized') throw new Error(result.reason || 'specialize no-op');
              code = result.source;
              method3Kind = 'specialized';
            } catch (error) {
              console.warn('[RocketDirectMethod3] specialize failed; lazy generic fallback', error);
              method3Kind = 'generic';
            }
          } else {
            method3Kind = 'generic';
          }
        }
        const entryPoint = passId === 'aerialFieldProduce' ? 'aerialFieldMain'
          : passId === 'aerialFieldResolve' ? PASSES.atmosphere.entryPoints.compute
          : stage ? owner[1].entry : PASSES[effectivePass].entryPoints.compute;
        // Exact assembled atmosphere source at module/cache submit; async hash only.
        if (passId === 'atmosphere') scheduleAtmosphereAssembledWgslDigest(bank, code);
        let pipeline;
        if (pipelineCache) {
          // Cache owns module diagnostics and pipeline creation; hits do neither again.
          pipeline = await report(passLabel(passId, 'pipeline'), () => {
            requireBankOpen(bank);
            return pipelineCache.getCompute(device, { code, entryPoint,
              bindGroups: pipelineGroupDescriptors(passId), assertOpen: () => requireBankOpen(bank) });
          });
        } else {
        const module = await report(passLabel(passId, 'shader'), async () => {
          requireBankOpen(bank);
          const shaderModule = device.createShaderModule({
            code,
            label: method3Kind === 'specialized' ? 'pro-directLighting-method3' : `pro-${passId}`,
          });
          await assertShaderClean(shaderModule);
          return shaderModule;
        });
        requireBankOpen(bank);
        const descriptor = {
          label: method3Kind === 'specialized' ? 'pro-directLighting-method3-pipeline' : `pro-${passId}-pipeline`,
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
        if (passId === 'directLighting' && method3Owner && method3Kind && bank === activeBank
            && method3Canonical.bankKey === currentBankKey(bank)) {
          method3Owner.adoptPipeline(method3Kind, pipeline);
          method3PublishedKey = method3Kind === 'specialized' ? 'method3' : 'generic';
        }
        notePreparation(bank, passId, 'ready');
        console.info(`[WebGPU] ready ${passId} (${Math.round(performance.now() - started)} ms)`);
        return pipeline;
      }, { isBackground: () => !compilerPriorityIsForeground(priority) && (Boolean(AERIAL_FIELD_ENTRIES[passId]) || bank.reliefSourceCapability !== activeBank.reliefSourceCapability) });
      // Failed optional stages remain explicitly retryable without poisoning
      // admission for other requested features.
      return tracked();
    }

    const prepareCanonicalCore = () => reportStage('Pro Render · core passes', async () => {
      const results = await Promise.allSettled(corePassOrder.map(passId => compilePass(passId, { quiet: true })));
      const failure = results.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    });
    const corePreparation = progressiveCore
      ? window.EngineProgressiveCore.create({ prepare: prepareCanonicalCore, signal }) : null;
    if (corePreparation) {
      for (const id of ['trace', 'preview', 'output']) await compilePass(id);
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
      return !transmissionPreparation || transmissionPreparation.isReady() && Boolean(pipelines.glass);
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

    // Cloud upgrades keep the historical union, including in-flight
    // activeBank.compilePromises. Rocket relief readiness (opt-in below) must
    // not copy that blind pending set onto a new bank.
    const requiredCloudPasses = () => [...new Set([...corePassOrder,
      ...(cooperativeAtmosphere ? ['atmosphereClouds'] : []),
      ...(transmissionPreparation?.getStatus().requestedBy ? ['glass'] : []),
      ...Object.keys(activeBank.pipelines), ...Object.keys(activeBank.compilePromises)])]
      .filter(id => !AERIAL_FIELD_ENTRIES[id]);
    const reliefRequiredPasses = () => rocketDirectMethod3
      ? rocketReliefAdmittedDemandPasses({
        corePassOrder,
        cooperativeAtmosphere,
        transmissionRequestedBy: transmissionPreparation?.getStatus().requestedBy ?? null,
        activePipelines: activeBank.pipelines,
        aerialFieldEntries: AERIAL_FIELD_ENTRIES,
      })
      : requiredCloudPasses();

    function setCloudTransportDemand(enabled) {
      if (typeof enabled !== 'boolean') throw TypeError('Cloud demand must be boolean');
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
      if (method3Owner) clearMethod3PublicationState();
      cloudReady = false;
      return true;
    }

    /**
     * After relief commit swaps in the prebuilt target generic Direct, re-admit
     * method3 only while the new active bank stays ordinary-dry eligible and the
     * requested method is exact 3. Coherent target generic keeps drawing until
     * the specialized candidate lands; epoch/bank/method checks drop stale work.
     */
    function ensureMethod3ReadmitForActiveBank() {
      if (!method3Owner || method3ReadmitJob) return method3ReadmitJob;
      const api = method3Api();
      const ownerStatus = method3Owner.getStatus();
      const method = method3RequestedMethod ?? ownerStatus.authoredMethod;
      if (!rocketDirectMethod3ShouldReadmitAfterReliefCommit({
        optedIn: rocketDirectMethod3,
        eligible: api.isEligibleOrdinaryDryRocketDirect(method3Profile(activeBank)),
        exactMethod3: api.isExactMethod3(method),
      })) return null;
      const owningBank = activeBank;
      const generationKey = currentBankKey(owningBank);
      const epoch = method3Epoch;
      const bankGeneric = owningBank.pipelines.directLighting ?? null;
      method3ReadmitJob = compilerAdmission.enqueue(async () => {
        requireBankOpen(owningBank);
        if (!rocketDirectMethod3ReadmitCompletionStillOwnsBank({
          generationKey,
          activeBankKey: currentBankKey(activeBank),
          epoch,
          completionEpoch: method3Epoch,
          cancelled: compilationStopped || Boolean(signal?.aborted),
        })) return null;
        if (!rocketDirectMethod3ShouldReadmitAfterReliefCommit({
          optedIn: rocketDirectMethod3,
          eligible: api.isEligibleOrdinaryDryRocketDirect(method3Profile(owningBank)),
          exactMethod3: api.isExactMethod3(method3RequestedMethod ?? method3Owner.getStatus().authoredMethod),
        })) return null;
        // Same Direct LOCAL leaf source as compilePass: transport graph file, not
        // PASSES['directLighting'] (that key is unknown to buildRayPassWGSL).
        const lightingStage = transports.direct.stages.find((stage) => stage.id === 'directLighting');
        const canonical = transportGraph('direct', owningBank).files[lightingStage.file];
        const specialized = api.specialize(canonical, {
          method: 3,
          variant: api.METHOD3_VARIANT,
          admitted: true,
          selector: window.EngineWgslModuleSelector,
          ray,
          entryPoint: transports.direct.entry,
        });
        if (specialized.status !== 'specialized') {
          console.warn('[RocketDirectMethod3] post-commit specialize no-op; keep bank generic', specialized.reason);
          return null;
        }
        const code = specialized.source;
        const entryPoint = transports.direct.entry;
        let pipeline;
        if (pipelineCache) {
          pipeline = await pipelineCache.getCompute(device, {
            code, entryPoint,
            bindGroups: pipelineGroupDescriptors('directLighting'),
            assertOpen: () => requireBankOpen(owningBank),
          });
        } else {
          const shaderModule = device.createShaderModule({
            code, label: 'pro-directLighting-method3-readmit',
          });
          await assertShaderClean(shaderModule);
          requireBankOpen(owningBank);
          const descriptor = {
            label: 'pro-directLighting-method3-readmit-pipeline',
            layout: ensurePipelineLayout('directLighting'),
            compute: { module: shaderModule, entryPoint },
          };
          pipeline = device.createComputePipelineAsync
            ? await device.createComputePipelineAsync(descriptor)
            : device.createComputePipeline(descriptor);
        }
        signal?.throwIfAborted();
        if (compilationStopped) throw new Error('Pro renderer disposed');
        // Post-await harden: method, bank object/revision, and cancellation may
        // have changed while GPU compilation was in flight.
        if (!rocketDirectMethod3ReadmitMayPublishAfterAwait({
          optedIn: rocketDirectMethod3,
          eligible: api.isEligibleOrdinaryDryRocketDirect(method3Profile(owningBank)),
          exactMethod3: api.isExactMethod3(method3RequestedMethod ?? method3Owner.getStatus().authoredMethod),
          generationKey,
          activeBankKey: currentBankKey(activeBank),
          epoch,
          completionEpoch: method3Epoch,
          cancelled: compilationStopped || Boolean(signal?.aborted),
          activeBankIsOwningBank: activeBank === owningBank,
        })) return null;
        // Adopt specialized before binding canonical so a concurrent publish cannot
        // install a prior bank's specialized handle into the new active bank.
        method3Owner.adoptPipeline('specialized', pipeline);
        if (bankGeneric) method3Owner.adoptPipeline('generic', bankGeneric);
        method3Canonical.source = canonical;
        method3Canonical.bankKey = generationKey;
        owningBank.pipelines.directLighting = pipeline;
        method3PublishedKey = 'method3';
        method3EffectiveMethod = 3;
        method3KeepPlaying = false;
        console.info('[WebGPU] ready directLighting method3 readmit');
        return pipeline;
      }, { isBackground: () => false });
      retainForeground(method3ReadmitJob);
      const readmitJob = method3ReadmitJob;
      readmitJob.finally(() => {
        if (method3ReadmitJob === readmitJob) method3ReadmitJob = null;
      }).catch((error) => {
        console.warn('[RocketDirectMethod3] post-commit readmit failed; keep bank generic', error);
      });
      return method3ReadmitJob;
    }
    function ensureLazyGenericDirectLighting(bank = activeBank) {
      if (!method3Owner || method3Owner.generic || method3GenericJob) return method3GenericJob;
      if (!method3Canonical.source || method3Canonical.bankKey !== currentBankKey(bank)) return null;
      const canonical = method3Canonical.source;
      const generationKey = method3Canonical.bankKey;
      const epoch = method3Epoch;
      const owningBank = bank;
      // Explicit incompatible-method lazy canonical Direct: foreground at the next
      // serial boundary. Never preempt the running shader and never fan out.
      method3GenericJob = compilerAdmission.enqueue(async () => {
        requireBankOpen(owningBank);
        if (method3Owner.generic) return method3Owner.generic;
        if (!rocketDirectMethod3CompletionStillOwnsBank({
          generationKey,
          canonicalBankKey: method3Canonical.bankKey,
          activeBankKey: currentBankKey(activeBank),
          epoch,
          completionEpoch: method3Epoch,
        })) return null;
        const entryPoint = transports.direct.entry;
        let pipeline;
        if (pipelineCache) {
          pipeline = await pipelineCache.getCompute(device, {
            code: canonical, entryPoint,
            bindGroups: pipelineGroupDescriptors('directLighting'),
            assertOpen: () => requireBankOpen(owningBank),
          });
        } else {
          const shaderModule = device.createShaderModule({
            code: canonical, label: 'pro-directLighting-generic-lazy',
          });
          await assertShaderClean(shaderModule);
          requireBankOpen(owningBank);
          const descriptor = {
            label: 'pro-directLighting-generic-lazy-pipeline',
            layout: ensurePipelineLayout('directLighting'),
            compute: { module: shaderModule, entryPoint },
          };
          pipeline = device.createComputePipelineAsync
            ? await device.createComputePipelineAsync(descriptor)
            : device.createComputePipeline(descriptor);
        }
        signal?.throwIfAborted();
        if (compilationStopped) throw new Error('Pro renderer disposed');
        if (!rocketDirectMethod3CompletionStillOwnsBank({
          generationKey,
          canonicalBankKey: method3Canonical.bankKey,
          activeBankKey: currentBankKey(activeBank),
          epoch,
          completionEpoch: method3Epoch,
        })) return null;
        method3Owner.adoptPipeline('generic', pipeline);
        if (activeBank === owningBank && currentBankKey(activeBank) === generationKey) {
          owningBank.pipelines.directLighting = pipeline;
          method3PublishedKey = 'generic';
        }
        return pipeline;
      }, { isBackground: () => false });
      retainForeground(method3GenericJob);
      method3GenericJob.finally(() => {
        if (method3GenericJob) method3GenericJob = null;
      }).catch(() => {});
      return method3GenericJob;
    }

    function setInitialAuthoredDirectLocalMethod(method) {
      if (!method3Owner) return null;
      return method3Owner.setInitialAuthoredMethod(method);
    }

    function buildMethod3PublicationStatus(ownerStatus, publication) {
      const transition = publication?.transition
        ?? (ownerStatus?.pending === 'failed' || ownerStatus?.pending === 'disposed'
          ? 'failure'
          : ownerStatus?.drawAllowed ? 'ready'
            : ownerStatus?.pending ? 'pending' : null);
      return Object.freeze({
        ...ownerStatus,
        modulePresent: true,
        published: method3PublishedKey ?? ownerStatus?.published ?? publication?.key ?? null,
        drawAllowed: publication?.drawAllowed === true,
        holdLastFrame: publication?.holdLastFrame === true,
        keepPlaying: publication?.keepPlaying === true,
        pending: publication?.pending ?? ownerStatus?.pending ?? null,
        key: publication?.key ?? ownerStatus?.key ?? null,
        pipeline: publication?.pipeline ?? null,
        requestedMethod: method3RequestedMethod,
        effectiveMethod: method3EffectiveMethod ?? publication?.effectiveMethod ?? null,
        transition,
        reason: publication?.reason ?? ownerStatus?.reason ?? null,
        mode: publication?.mode ?? null,
        note: 'CPU/RHI admission only; not GPU/visual/FPS acceptance',
      });
    }

    function publishDirectLocalShadowMethod(method) {
      if (!method3Owner) return null;
      method3RequestedMethod = method;
      if (compilationStopped) {
        method3Owner.dispose();
        method3KeepPlaying = false;
        method3EffectiveMethod = undefined;
        method3PublishedKey = null;
        const stopped = method3Owner.getStatus();
        method3LastPublication = buildMethod3PublicationStatus(stopped, resolveRocketDirectMethod3FramePublication({
          optedIn: true,
          requestedMethod: method,
          ownerStatus: stopped,
          specializedPipeline: null,
          exactMethod3: (value) => method3Api().isExactMethod3(value),
        }));
        return method3LastPublication;
      }
      // Do not pass canonicalSource here: owner's ensureGeneric uses the mock
      // compile hook. Production compiles the real generic bank lazily below.
      const status = method3Owner.publishAtDraw(method);
      const ownsActive = method3OwnsActiveBank();
      if (status.wantGeneric && ownsActive) ensureLazyGenericDirectLighting(activeBank);
      const publication = resolveRocketDirectMethod3FramePublication({
        optedIn: true,
        requestedMethod: method,
        ownerStatus: status,
        specializedPipeline: method3Owner.specialized,
        exactMethod3: (value) => method3Api().isExactMethod3(value),
      });
      // Incompatible published banks keep their own Direct pipeline authoritative;
      // never install a prior bank's specialized/generic handle into them.
      if (rocketDirectMethod3ShouldInstallPipeline({
        canonicalBankKey: method3Canonical.bankKey,
        activeBankKey: currentBankKey(activeBank),
        drawAllowed: publication.drawAllowed,
        pipeline: publication.pipeline,
      })) {
        if (pipelines.directLighting !== publication.pipeline) {
          pipelines.directLighting = publication.pipeline;
        }
        method3PublishedKey = publication.key;
        method3KeepPlaying = publication.keepPlaying === true;
        method3EffectiveMethod = publication.effectiveMethod;
        method3LastPublication = buildMethod3PublicationStatus(status, publication);
        return method3LastPublication;
      }
      method3KeepPlaying = false;
      method3EffectiveMethod = undefined;
      if (!ownsActive) {
        method3LastPublication = buildMethod3PublicationStatus(status, {
          mode: 'bank-authoritative',
          drawAllowed: Boolean(pipelines.directLighting),
          holdLastFrame: false,
          keepPlaying: false,
          requestedMethod: method,
          effectiveMethod: null,
          pending: null,
          pipeline: pipelines.directLighting ?? null,
          key: null,
          transition: pipelines.directLighting ? 'ready' : 'pending',
          reason: 'active bank Direct remains authoritative',
        });
        return method3LastPublication;
      }
      method3LastPublication = buildMethod3PublicationStatus(status, publication);
      return method3LastPublication;
    }

    function getDirectLocalMethod3EffectiveUploadMethod() {
      // Specialized bank is only FrameUBO-safe with exact method 3 for every
      // stereo/compare view. Generic publication leaves per-view methods alone.
      if (!method3Owner) return null;
      if (method3PublishedKey === 'method3' && method3EffectiveMethod != null) {
        return method3EffectiveMethod;
      }
      return null;
    }

    function consumeDirectLocalMethod3TransitionLog() {
      if (!method3Owner || !method3LastPublication) return null;
      const status = method3LastPublication;
      const key = [
        status.transition ?? '',
        status.requestedMethod ?? '',
        status.effectiveMethod ?? '',
        status.pending ?? '',
        status.keepPlaying === true ? '1' : '0',
        status.failed === true ? '1' : '0',
      ].join('|');
      if (key === method3LastLoggedTransitionKey) return null;
      method3LastLoggedTransitionKey = key;
      return Object.freeze({
        transition: status.transition,
        requestedMethod: status.requestedMethod,
        effectiveMethod: status.effectiveMethod,
        pending: status.pending,
        keepPlaying: status.keepPlaying === true,
        failed: status.failed === true,
      });
    }

    function getDirectLocalMethod3Status() {
      if (!method3Owner) {
        return Object.freeze({
          optedIn: false,
          eligible: false,
          modulePresent: Boolean(method3Api()),
          published: null,
          pending: null,
          holdLastFrame: false,
          keepPlaying: false,
          requestedMethod: undefined,
          effectiveMethod: undefined,
          transition: null,
          specializedFirstBootstrap: false,
          note: 'opt-in off',
        });
      }
      if (method3LastPublication) return method3LastPublication;
      const status = method3Owner.getStatus();
      return buildMethod3PublicationStatus(status, resolveRocketDirectMethod3FramePublication({
        optedIn: true,
        requestedMethod: method3RequestedMethod ?? status.authoredMethod,
        ownerStatus: status,
        specializedPipeline: method3Owner.specialized,
        exactMethod3: (value) => method3Api().isExactMethod3(value),
      }));
    }

    // Full is absorbing; an incompatible specialized packet needs full source.
    const reliefCapabilityTarget = capability => activeBank.reliefSourceCapability === 'full' ? 'full'
      : capability === 'overview-v1' && activeBank.reliefSourceCapability === 'regional-v1' ? 'regional-v1'
      : capability === 'overview-v1' && activeBank.reliefSourceCapability !== 'overview-v1' ? 'full' : capability;
    const reliefTarget = capability => bankFor(reliefCapabilityTarget(capability), cloudDemand || activeBank.cloudTransport);
    const reliefBankReady = bank => reliefRequiredPasses().every(id => Boolean(bank.pipelines[id]));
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
          for (const id of reliefRequiredPasses()) await compilePass(id, { quiet: true, assertWanted }, target);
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
          method3ReliefSnapshot = method3Owner ? snapshotMethod3PublicationState() : null;
          if (method3Owner) clearMethod3PublicationState();
          activeBank = published;
          ({ pipelines, transportGraphs } = activeBank);
          // Target bank already holds coherent generic Direct from inactive prep.
          // Re-admit method3 only when the new active bank is still eligible.
          if (method3Owner) ensureMethod3ReadmitForActiveBank();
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
          if (method3Owner) {
            restoreMethod3PublicationState(method3ReliefSnapshot);
            method3ReliefSnapshot = null;
          }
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

    function createSceneBindGroup(buffer, reliefBuffer = sceneBuffers.globalReliefBuffer) {
      return device.createBindGroup({
        layout: sceneBindGroupLayout,
        entries: [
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
        ],
      });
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
        || (skipIndirect && passId === 'indirect') || Boolean(pipelines[passId]));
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

    return {
      sunLensLayout,
      hasSunLens,
      get pipelines() { return pipelines; },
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
          // Commit/rollback generation for same-frame QA correlation; not a GPU fence.
          publication: reliefPublication,
          state: ready ? 'ready' : failure ? 'error' : !reliefRequested ? 'unrequested'
            : reliefBankReady(target) ? 'prepared' : foregroundBlocked() ? 'queued' : 'compiling',
          waitingFor: ready || !reliefRequested ? null : !transmissionObserved ? 'first-transmission-observation'
            : foregroundPreparations.size ? 'active-image' : null,
          preparation: target.preparationSnapshot,
          error: failure ? String(failure.error?.message ?? failure.error) : null });
      },
      getActivePipelinePreparationStatus() {
        return snapshotActivePipelinePreparation(activeBank.preparationSnapshot, {
          nowMs: performance.now(),
          stageDistinction: pipelineCache ? 'combined-cache' : 'shader-then-pipeline',
          ownerFor: id => stageOwner(id)?.[0] ?? (AERIAL_FIELD_ENTRIES[id] ? 'aerialField' : null),
        });
      },
      setCloudTransportDemand,
      publishCloudTransport,
      setInitialAuthoredDirectLocalMethod,
      publishDirectLocalShadowMethod,
      getDirectLocalMethod3Status,
      getDirectLocalMethod3EffectiveUploadMethod,
      consumeDirectLocalMethod3TransitionLog,
      getCloudTransportStatus() {
        return Object.freeze({ capable: activeBank.cloudTransport, requested: cloudDemand,
          state: activeBank.cloudTransport ? 'ready' : cloudFailure ? 'error' : cloudReady ? 'prepared'
            : cloudUpgrade ? 'compiling' : 'idle',
          error: cloudFailure ? String(cloudFailure.error?.message ?? cloudFailure.error) : null });
      },
      stopCompilation() {
        compilationStopped = true;
        method3Owner?.dispose();
        for (const bank of banks.values()) retireAtmosphereAssembledWgsl(bank);
        signal?.removeEventListener('abort', onCompilerAbort);
        compilerAdmission.stop();
        corePreparation?.stop();
        return Promise.allSettled([corePreparation?.whenIdle(), transmissionPreparation?.close(), transmissionObserverPromise,
          cloudUpgrade, method3GenericJob, ...reliefUpgrades.values(), compilerAdmission.whenIdle(),
          ...[...banks.values()].flatMap(bank => Object.values(bank.compilePromises))]);
      },
      getAtmosphereAssembledWgslSha256,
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
      publishCore() { return corePreparation?.beginFrame() ?? false; },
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
      hasGlossyPass: () => Boolean(pipelines.glossy),
      hasIndirectPass: () => Boolean(pipelines.indirect),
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
      createDirectTransportResources(targetWidth, targetHeight) {
        if (!transportGraphs.direct || !pipelines.direct) throw new Error('Direct transport pipelines not ready');
        return window.EngineWebGPUGlassTransport.createWebGPUTransport({ device, layouts: transportLayouts,
          stages: DIRECT_TRANSPORT_STAGES, label: 'direct',
          recordStride: transportGraphs.direct.manifest.bytesPerPixel, targetWidth, targetHeight });
      },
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

  /**
   * Opt-in Rocket relief bank demand: core + transmission request + already
   * published active pipelines. Deliberately omits activeBank.compilePromises
   * so a pending irrelevant pass cannot block or widen relief readiness.
   * Ready/transmissive passes stay required via pipelines or requestedBy.
   */
  function rocketReliefAdmittedDemandPasses({
    corePassOrder = [],
    cooperativeAtmosphere = false,
    transmissionRequestedBy = null,
    activePipelines = null,
    aerialFieldEntries = null,
  } = {}) {
    const pipelines = activePipelines && typeof activePipelines === 'object' ? activePipelines : {};
    const aerial = aerialFieldEntries && typeof aerialFieldEntries === 'object' ? aerialFieldEntries : {};
    return [...new Set([
      ...corePassOrder,
      ...(cooperativeAtmosphere ? ['atmosphereClouds'] : []),
      ...(transmissionRequestedBy ? ['glass'] : []),
      ...Object.keys(pipelines),
    ])].filter(id => !aerial[id]);
  }

  function rocketReliefBankIsReady(bank, demandPasses) {
    const pipelines = bank?.pipelines && typeof bank.pipelines === 'object' ? bank.pipelines : {};
    return (Array.isArray(demandPasses) ? demandPasses : []).every(id => Boolean(pipelines[id]));
  }

  /** Canonical Direct method3 receipts belong to one bank key only. */
  function rocketDirectMethod3OwnerOwnsBank({ canonicalBankKey = null, activeBankKey = null } = {}) {
    return canonicalBankKey != null && activeBankKey != null && canonicalBankKey === activeBankKey;
  }

  /** Install owner pipelines only while the active bank still owns the receipt. */
  function rocketDirectMethod3ShouldInstallPipeline({
    canonicalBankKey = null,
    activeBankKey = null,
    drawAllowed = false,
    pipeline = null,
  } = {}) {
    return drawAllowed === true
      && pipeline != null
      && rocketDirectMethod3OwnerOwnsBank({ canonicalBankKey, activeBankKey });
  }

  /** Stale lazy-generic completion/cleanup must never adopt or publish. */
  function rocketDirectMethod3CompletionStillOwnsBank({
    generationKey = null,
    canonicalBankKey = null,
    activeBankKey = null,
    epoch = 0,
    completionEpoch = 0,
  } = {}) {
    return generationKey != null
      && generationKey === canonicalBankKey
      && generationKey === activeBankKey
      && epoch === completionEpoch;
  }

  /** Post-commit method3 readmit only for opted-in eligible exact method3. */
  function rocketDirectMethod3ShouldReadmitAfterReliefCommit({
    optedIn = false,
    eligible = false,
    exactMethod3 = false,
  } = {}) {
    return optedIn === true && eligible === true && exactMethod3 === true;
  }

  /**
   * Post-commit specialize completion: generation must still be the live active
   * bank and epoch must match. Cancelled/superseded/old-bank work never publishes.
   * Canonical may still be unbound until adopt finishes.
   */
  function rocketDirectMethod3ReadmitCompletionStillOwnsBank({
    generationKey = null,
    activeBankKey = null,
    epoch = 0,
    completionEpoch = 0,
    cancelled = false,
  } = {}) {
    return cancelled !== true
      && generationKey != null
      && generationKey === activeBankKey
      && epoch === completionEpoch;
  }

  /**
   * After awaited GPU compile: recheck exact method3, bank object/revision, and
   * cancellation before specialized publication. Otherwise keep bank generic.
   */
  function rocketDirectMethod3ReadmitMayPublishAfterAwait({
    optedIn = false,
    eligible = false,
    exactMethod3 = false,
    generationKey = null,
    activeBankKey = null,
    epoch = 0,
    completionEpoch = 0,
    cancelled = false,
    activeBankIsOwningBank = false,
  } = {}) {
    return activeBankIsOwningBank === true
      && rocketDirectMethod3ShouldReadmitAfterReliefCommit({
        optedIn, eligible, exactMethod3,
      })
      && rocketDirectMethod3ReadmitCompletionStillOwnsBank({
        generationKey, activeBankKey, epoch, completionEpoch, cancelled,
      });
  }

  /**
   * Opt-in specialized-first frame publication. When UI leaves exact method3
   * while generic Direct is still pending, keep drawing the prior specialized
   * bank with effective method 3 (same FrameUBO method for every view) instead
   * of holding. Retain hold when no compatible prior pipeline exists or the
   * owner failed/disposed. Non-opt-in callers stay passthrough.
   */
  function resolveRocketDirectMethod3FramePublication({
    optedIn = false,
    requestedMethod,
    ownerStatus = null,
    specializedPipeline = null,
    exactMethod3 = (method) => method === 3,
  } = {}) {
    if (optedIn !== true) {
      return Object.freeze({
        mode: 'passthrough',
        drawAllowed: ownerStatus?.drawAllowed === true,
        holdLastFrame: ownerStatus?.holdLastFrame === true,
        keepPlaying: false,
        requestedMethod,
        effectiveMethod: requestedMethod,
        pending: ownerStatus?.pending ?? null,
        pipeline: ownerStatus?.pipeline ?? null,
        key: ownerStatus?.key ?? null,
        transition: ownerStatus?.pending === 'failed' || ownerStatus?.pending === 'disposed'
          ? 'failure'
          : ownerStatus?.drawAllowed === true ? 'ready'
            : ownerStatus?.pending ? 'pending' : null,
      });
    }
    if (!ownerStatus) {
      return Object.freeze({
        mode: 'hold',
        drawAllowed: false,
        holdLastFrame: true,
        keepPlaying: false,
        requestedMethod,
        effectiveMethod: null,
        pending: 'unavailable',
        pipeline: null,
        key: null,
        transition: 'failure',
        reason: 'method3 owner missing',
      });
    }
    if (ownerStatus.pending === 'failed' || ownerStatus.pending === 'disposed') {
      return Object.freeze({
        mode: 'hold',
        drawAllowed: false,
        holdLastFrame: true,
        keepPlaying: false,
        requestedMethod,
        effectiveMethod: null,
        pending: ownerStatus.pending,
        pipeline: null,
        key: ownerStatus.key ?? null,
        transition: 'failure',
        reason: ownerStatus.reason ?? ownerStatus.pending,
      });
    }
    if (ownerStatus.drawAllowed === true && ownerStatus.pipeline) {
      const key = ownerStatus.key ?? null;
      const effectiveMethod = key === 'method3' ? 3 : requestedMethod;
      return Object.freeze({
        mode: 'ready',
        drawAllowed: true,
        holdLastFrame: false,
        keepPlaying: false,
        requestedMethod,
        effectiveMethod,
        pending: null,
        pipeline: ownerStatus.pipeline,
        key,
        transition: 'ready',
        reason: ownerStatus.reason ?? null,
      });
    }
    // Safe keep-playing: prior specialized analytic bank remains coherent while
    // lazy generic compiles. Never mix specialized code with a non-3 upload.
    if (
      ownerStatus.pending === 'generic'
      && specializedPipeline
      && exactMethod3(requestedMethod) !== true
    ) {
      return Object.freeze({
        mode: 'keep-playing',
        drawAllowed: true,
        holdLastFrame: false,
        keepPlaying: true,
        requestedMethod,
        effectiveMethod: 3,
        pending: 'generic',
        pipeline: specializedPipeline,
        key: 'method3',
        transition: 'pending',
        reason: 'keep prior analytic until generic ready',
      });
    }
    // Bootstrap / specialized pending before any Direct bank exists: do not invent
    // a hold-last-frame. Progressive preview draws without Direct; the RHI delays
    // first canonical publication until drawAllowed.
    if (
      (ownerStatus.pending === 'specialized' || ownerStatus.pending === 'generic')
      && !specializedPipeline
      && ownerStatus.holdLastFrame !== true
    ) {
      return Object.freeze({
        mode: 'pending',
        drawAllowed: false,
        holdLastFrame: false,
        keepPlaying: false,
        requestedMethod,
        effectiveMethod: null,
        pending: ownerStatus.pending,
        pipeline: null,
        key: ownerStatus.key ?? null,
        transition: 'pending',
        reason: ownerStatus.reason
          || (ownerStatus.pending === 'specialized' ? 'specialized pending' : 'generic pending'),
      });
    }
    return Object.freeze({
      mode: 'hold',
      drawAllowed: false,
      holdLastFrame: true,
      keepPlaying: false,
      requestedMethod,
      effectiveMethod: null,
      pending: ownerStatus.pending ?? 'hold',
      pipeline: null,
      key: ownerStatus.key ?? null,
      transition: ownerStatus.pending === 'specialized' || ownerStatus.pending === 'generic'
        ? 'pending'
        : 'failure',
      reason: ownerStatus.reason
        || (specializedPipeline ? 'hold without keep-playing path' : 'no prior compatible pipeline'),
    });
  }

  window.EngineWebGPUProPipelines = {
    createWebGPUProRenderPipelines,
    getProResourceContracts,
  };
})();
