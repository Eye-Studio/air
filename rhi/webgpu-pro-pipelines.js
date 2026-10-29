(function () {
  const {
    buildRayPassWGSL,
    buildGlassTransportWGSL,
    buildSpecularTransportWGSL,
    buildDirectTransportWGSL,
    buildGlossyTransportWGSL,
    getGlassTransportStages,
    getDirectTransportStages,
    SPECULAR_TRANSPORT_STAGES,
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
    glass: 'glass',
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
    aerialFieldResolve: [
      ...PRO_BUFFER_LAYOUT_ENTRIES.atmosphere,
      { binding: 10, visibility: COMPUTE, storageTexture: ST('read-only', 'rgba32float') },
    ],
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

  async function createWebGPUProRenderPipelines(device, options) {
    const pipelineCache = options.pipelineCache ?? null;
    const glassSolarVisibilityStage = options.glassSolarVisibilityStage === undefined ? false : options.glassSolarVisibilityStage;
    const { maxSpheres, sceneBuffers, sceneTextures, onStage, signal, primaryTransmission = true, primaryWater = true, worldGeometry = true, lineLighting = true, glassSkyStage = false, globalRelief = false, cooperativeAtmosphere = false, spatialAtmosphere = false, cloudTransport = true, skyFrame = false, skyViewLut = false, skyWavefront = false, reliefFrame = false } = options;
    if (typeof reliefFrame !== 'boolean') throw TypeError('reliefFrame must be boolean');
    if (reliefFrame && (!skyFrame || !globalRelief)) throw TypeError('ReliefFrame requires per-view SkyFrame and global relief');
    if (typeof skyViewLut !== 'boolean') throw TypeError('skyViewLut must be boolean');
    if (typeof skyWavefront !== 'boolean') throw TypeError('skyWavefront must be boolean');
    if (skyWavefront) getDirectTransportStages({ skyWavefront, worldGeometry, primaryWater, skyFrame, skyViewLut, cooperativeAtmosphere });
    if (skyViewLut && !skyFrame) throw TypeError('SkyView LUT requires per-view SkyFrame ownership');
    if (typeof skyFrame !== 'boolean') throw TypeError('skyFrame must be boolean');
    if (skyFrame && (!worldGeometry || primaryWater || cooperativeAtmosphere)) throw TypeError('SkyFrame requires a non-cooperative dry world');
    if (typeof cloudTransport !== 'boolean') throw TypeError('cloudTransport must be boolean');
    if (typeof cooperativeAtmosphere !== 'boolean') throw TypeError('cooperativeAtmosphere must be boolean');
    if (typeof spatialAtmosphere !== 'boolean') throw TypeError('spatialAtmosphere must be boolean');
    if (spatialAtmosphere && !cooperativeAtmosphere) throw TypeError('Spatial atmosphere requires cooperative atmosphere');
    if (spatialAtmosphere && typeof window.EngineAtmosphereSpatialLayout?.getAtmosphereSpatialDispatch !== 'function') {
      throw Error('Spatial atmosphere layout owner missing');
    }
    if (cooperativeAtmosphere && (!worldGeometry || primaryWater)) throw TypeError('Cooperative atmosphere requires a dry world');
    if (typeof primaryTransmission !== 'boolean') throw new TypeError('primaryTransmission must be boolean');
    if (typeof primaryWater !== 'boolean') throw new TypeError('primaryWater must be boolean');
    if (typeof worldGeometry !== 'boolean') throw new TypeError('worldGeometry must be boolean');
    if (typeof globalRelief !== 'boolean') throw new TypeError('globalRelief must be boolean');
    if (typeof lineLighting !== 'boolean') throw new TypeError('lineLighting must be boolean');
    const glassStages = getGlassTransportStages({primaryWater, glassSkyStage, glassSolarVisibilityStage});
    // Without primary water/ring hits, specular never consumes the glass output.
    const reflectionPassOrder = PRO_RENDER_REFLECTION_ORDER.filter(id => primaryTransmission || id !== 'glass');
    // Match native: a world's base image already contains its atmosphere.
    const corePassOrder = worldGeometry ? [...PRO_RENDER_CORE_ORDER, 'atmosphere',
      ...(cloudTransport && cooperativeAtmosphere ? ['atmosphereClouds'] : [])] : PRO_RENDER_CORE_ORDER.slice();
    const ray = window.EngineShaderChunks.webgpuRay;
    const computeStage = GPUShaderStage.COMPUTE;

    const producerSceneDescriptor = { entries: sceneBindGroupLayoutEntries(computeStage) };
    const producerSceneLayout = device.createBindGroupLayout(producerSceneDescriptor);
    const sceneLayoutDescriptor = skyFrame ? { entries: [
      ...sceneBindGroupLayoutEntries(computeStage),
      { binding: 19, visibility: computeStage, buffer: { type: 'uniform', minBindingSize: 32 } },
      ...(skyViewLut ? [
        { binding: 20, visibility: computeStage, texture: { sampleType: 'float' } },
        { binding: 21, visibility: computeStage, sampler: {} },
      ] : []),
    ] } : producerSceneDescriptor;
    const sceneBindGroupLayout = skyFrame ? device.createBindGroupLayout(sceneLayoutDescriptor) : producerSceneLayout;
    const skyOutputDescriptor = { entries: [
      { binding: 0, visibility: computeStage, buffer: { type: 'storage', minBindingSize: 32 } },
    ] };
    const skyOutputLayout = skyFrame ? device.createBindGroupLayout(skyOutputDescriptor) : null;
    const skyEmptyDescriptor = { entries: [] };
    const skyEmptyLayout = skyFrame ? device.createBindGroupLayout(skyEmptyDescriptor) : null;
    const skyViewOutputDescriptor = { entries: [
      { binding: 0, visibility: computeStage, storageTexture: ST('write-only', GBUF_FORMAT) },
    ] };
    const skyViewOutputLayout = skyViewLut ? device.createBindGroupLayout(skyViewOutputDescriptor) : null;
    const skyViewSampler = skyViewLut ? device.createSampler({ label: 'skyViewLut-linear-wrap',
      addressModeU: 'repeat', addressModeV: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear' }) : null;
    let skyFrameOwner = null;

    const proBufferLayouts = {};
    const pipelineLayouts = {};
    for (const layoutKey of Object.keys(PRO_BUFFER_LAYOUT_ENTRIES)) {
      proBufferLayouts[layoutKey] = device.createBindGroupLayout({
        entries: PRO_BUFFER_LAYOUT_ENTRIES[layoutKey],
      });
    }

    const makeBank = enabled => ({ cloudTransport: enabled, pipelines: {}, compilePromises: {}, transportGraphs: {}, paused: false });
    const banks = new Map([[cloudTransport, makeBank(cloudTransport)]]);
    let activeBank = banks.get(cloudTransport);
    let { pipelines, transportGraphs } = activeBank;
    let compilationStopped = false;
    let compilerTail = Promise.resolve();
    let aerialFieldEnabled = false;
    const aerialFieldLayouts = {};
    const aerialFieldLayout = id => aerialFieldLayouts[id] ||= device.createBindGroupLayout({ entries: AERIAL_FIELD_ENTRIES[id] });
    let cloudDemand = cloudTransport, cloudUpgrade = null, cloudReady = false, cloudFailure = null;
    const requireBankOpen = bank => {
      signal?.throwIfAborted();
      if (compilationStopped) throw new Error('Pro renderer disposed');
      if (bank.paused) {
        const error = new Error('Cloud transport preparation deferred'); error.name = 'AbortError'; throw error;
      }
    };
    const transports = {
      direct: { stages: skyWavefront ? getDirectTransportStages({ skyWavefront, worldGeometry, primaryWater, skyFrame, skyViewLut, cooperativeAtmosphere }) : DIRECT_TRANSPORT_STAGES, build: buildDirectTransportWGSL, entry: 'directMain' },
      glass: { stages: glassStages, build: buildGlassTransportWGSL, entry: 'glassMain' },
      specular: { stages: SPECULAR_TRANSPORT_STAGES, build: buildSpecularTransportWGSL, entry: 'specularMain' },
      glossy: { stages: GLOSSY_TRANSPORT_STAGES, build: buildGlossyTransportWGSL, entry: 'glossyMain' },
    };
    const stageOwner = passId => Object.entries(transports).find(([, transport]) => transport.stages.some(stage => stage.id === passId));
    const transportGraph = (id, bank = activeBank) => {
      const { transportGraphs } = bank;
      if (transportGraphs[id]) return transportGraphs[id];
      const graph = transports[id].build(ray, { maxSpheres, worldGeometry, primaryWater, lineLighting, glassSkyStage, glassSolarVisibilityStage, globalRelief, cooperativeAtmosphere, cloudTransport: bank.cloudTransport, ...(skyFrame ? { skyFrame: true } : {}), skyViewLut, skyWavefront, ...(reliefFrame ? { reliefFrame: true } : {}) });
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
        if (passId === 'skyFrame' || passId === 'skyViewLut') {
          return pipelineLayouts[passId] = device.createPipelineLayout({
            bindGroupLayouts: [producerSceneLayout, skyEmptyLayout, passId === 'skyFrame' ? skyOutputLayout : skyViewOutputLayout],
          });
        }
        const owner = stageOwner(passId);
        const stage = owner?.[1].stages.find(stage => stage.id === passId);
        pipelineLayouts[passId] = device.createPipelineLayout({
          bindGroupLayouts: [sceneBindGroupLayout, layoutForPass(passId), ...(
            stage ? [transportLayouts[stage.readonly ? 'read' : 'write']] : [])],
        });
      }
      return pipelineLayouts[passId];
    }

    function passLabel(passId, suffix) {
      const label = PASSES[passId]?.label || passId;
      return suffix ? `${label} · ${suffix}` : label;
    }

    function pipelineGroupDescriptors(passId) {
      if (AERIAL_FIELD_ENTRIES[passId]) return [sceneLayoutDescriptor, { entries: AERIAL_FIELD_ENTRIES[passId] }];
      if (passId === 'skyFrame' || passId === 'skyViewLut') {
        return [producerSceneDescriptor, skyEmptyDescriptor,
          passId === 'skyFrame' ? skyOutputDescriptor : skyViewOutputDescriptor];
      }
      const owner = stageOwner(passId);
      const stage = owner?.[1].stages.find(stage => stage.id === passId);
      const key = PASS_LAYOUT_KEY[passId] || PASS_LAYOUT_KEY[owner?.[0]] || owner?.[0];
      return [sceneLayoutDescriptor, { entries: PRO_BUFFER_LAYOUT_ENTRIES[key] },
        ...(stage ? [transportLayoutDescriptors[stage.readonly ? 'read' : 'write']] : [])];
    }

    async function compilePass(passId, options = {}, bank = activeBank) {
      requireBankOpen(bank);
      if (passId === 'skyFrame' && !skyFrame) throw new Error('SkyFrame is absent from this graph');
      if (passId === 'skyViewLut' && !skyViewLut) throw new Error('SkyView LUT is absent from this graph');
      const { pipelines, compilePromises } = bank;
      if (!primaryTransmission && (passId === 'glass' || stageOwner(passId)?.[0] === 'glass')) {
        throw new Error('Primary transmission is absent from this scene');
      }
      const { quiet = false } = options;
      if (pipelines[passId]) return pipelines[passId];
      if (compilePromises[passId]) return compilePromises[passId];
      const tracked = () => {
        const attempt = compilePromises[passId];
        attempt.catch(() => {
          if (compilePromises[passId] === attempt) delete compilePromises[passId];
        });
        return attempt;
      };
      if (transports[passId]) {
        compilePromises[passId] = (async () => {
          transportGraph(passId, bank);
          for (const stage of transports[passId].stages) await compilePass(stage.id, options, bank);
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
      compilePromises[passId] = compilerTail.then(async () => {
        requireBankOpen(bank);
        const started = performance.now();
        console.info(`[WebGPU] compiling ${passId}`);
        const owner = stageOwner(passId);
        const stage = owner?.[1].stages.find(stage => stage.id === passId);
        const fieldStage = passId === 'aerialFieldProduce' || passId === 'aerialFieldResolve';
        const effectivePass = passId === 'atmosphereClouds' || fieldStage ? 'atmosphere' : passId;
        const producer = passId === 'skyFrame' || passId === 'skyViewLut';
        const producerBase = producer ? buildRayPassWGSL(ray, 'direct', {
          maxSpheres, worldGeometry, primaryWater, lineLighting, globalRelief, cloudTransport: false, pruneStageFunctions: false,
        }) : null;
        if (fieldStage && !bank.aerialFieldGraph) {
          const source = buildRayPassWGSL(ray, 'atmosphere', {
            maxSpheres, worldGeometry, primaryWater, lineLighting, globalRelief,
            cloudTransport: false, pruneStageFunctions: false,
          });
          const graph = window.EngineAerialField.build(source);
          const select = window.EngineWgslModuleSelector.selectStageModuleSource;
          bank.aerialFieldGraph = {
            aerialFieldProduce: select(graph.producer, 'aerialFieldMain'),
            aerialFieldResolve: select(graph.resolve, 'atmosphereMain'),
          };
        }
        const code = fieldStage ? bank.aerialFieldGraph[passId] : producer ? ray[passId === 'skyFrame' ? 'createSkyFrameProducerWGSL' : 'createSkyViewLutProducerWGSL'](
          producerBase, passId === 'skyFrame' ? { reliefFrame } : undefined
        ) : stage ? transportGraph(owner[0], bank).files[stage.file] : buildRayPassWGSL(ray, effectivePass, {
          maxSpheres, worldGeometry, primaryWater, lineLighting, globalRelief, cloudTransport: bank.cloudTransport,
          cooperativeAtmosphere: cooperativeAtmosphere && passId !== 'atmosphereClouds',
          spatialAtmosphere: spatialAtmosphere && passId !== 'atmosphereClouds',
          primarySkyDeferred: cooperativeAtmosphere,
          ...(skyFrame ? { skyFrame: true } : {}),
          skyViewLut,
          ...(reliefFrame ? { reliefFrame: true } : {}),
        });
        const entryPoint = passId === 'aerialFieldProduce' ? 'aerialFieldMain' : passId === 'skyFrame' ? 'skyFrameMain' : passId === 'skyViewLut' ? 'skyViewLutMain' : stage ? owner[1].entry : PASSES[effectivePass].entryPoints.compute;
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
        console.info(`[WebGPU] ready ${passId} (${Math.round(performance.now() - started)} ms)`);
        return pipeline;
      });
      // Failed optional stages remain explicitly retryable without poisoning
      // admission for other requested features.
      compilerTail = compilePromises[passId].catch(() => {});

      return tracked();
    }

    if (skyFrame) {
      await compilePass('skyFrame');
      if (skyViewLut) await compilePass('skyViewLut');
      skyFrameOwner = window.EngineWebGPUSkyFrame.create({ device, pipeline: pipelines.skyFrame,
        outputLayout: skyOutputLayout, emptyLayout: skyEmptyLayout,
        skyViewLut: skyViewLut ? { pipeline: pipelines.skyViewLut, outputLayout: skyViewOutputLayout, width: 256, height: 128 } : null });
    }
    await reportStage('Pro Render · core passes', async () => {
      const results = await Promise.allSettled(corePassOrder.map(passId => compilePass(passId, { quiet: true })));
      const failure = results.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    });

    const requiredCloudPasses = () => [...new Set([...corePassOrder,
      ...(cooperativeAtmosphere ? ['atmosphereClouds'] : []),
      ...Object.keys(activeBank.pipelines), ...Object.keys(activeBank.compilePromises)])]
      .filter(id => !AERIAL_FIELD_ENTRIES[id]);

    function setCloudTransportDemand(enabled) {
      if (typeof enabled !== 'boolean') throw TypeError('Cloud demand must be boolean');
      if (compilationStopped) throw new Error('Pro renderer disposed');
      const previousDemand = cloudDemand;
      cloudDemand = enabled;
      if (enabled && !previousDemand) cloudFailure = null;
      if (activeBank.cloudTransport) return;
      if (!banks.has(true)) banks.set(true, makeBank(true));
      const target = banks.get(true);
      // Solar camera data is cloud-independent and keeps the same scene ABI.
      if (skyFrame) target.pipelines.skyFrame ||= pipelines.skyFrame;
      if (skyViewLut) target.pipelines.skyViewLut ||= pipelines.skyViewLut;
      target.paused = !enabled;
      if (!enabled) { cloudReady = false; return; }
      if (cloudUpgrade || cloudReady || cloudFailure) return;
      cloudUpgrade = (async () => {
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
    }

    function publishCloudTransport() {
      if (compilationStopped || !cloudDemand || !cloudReady || activeBank.cloudTransport) return false;
      const target = banks.get(true);
      if (requiredCloudPasses().some(id => !target.pipelines[id])) {
        cloudReady = false; setCloudTransportDemand(true); return false;
      }
      activeBank = target;
      ({ pipelines, transportGraphs } = activeBank);
      cloudReady = false;
      return true;
    }

    async function compileReflectionPasses({ skipGlossy = false, skipIndirect = false, skipSpecular = false } = {}) {
      if (typeof skipGlossy !== 'boolean' || typeof skipIndirect !== 'boolean') throw new TypeError('Reflection demand must be boolean');
      validateSpecularBypass({ skipGlossy, skipIndirect, skipSpecular });
      const result = [];
      for (const passId of reflectionPassOrder) {
        if (skipSpecular && passId === 'specular') continue;
        if (skipGlossy && passId === 'glossy') continue;
        if (skipIndirect && passId === 'indirect') continue;
        result.push(await compilePass(passId, { quiet: true }));
      }
      return result;
    }

    function createSceneBindGroup(buffer, reliefBuffer = sceneBuffers.globalReliefBuffer) {
      const entries = [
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
      if (!skyFrameOwner) return device.createBindGroup({ layout: sceneBindGroupLayout, entries });
      const skyBuffer = skyFrameOwner.allocate(buffer);
      const producerSceneBindGroup = device.createBindGroup({ layout: producerSceneLayout, entries });
      const group = device.createBindGroup({ layout: sceneBindGroupLayout,
        entries: [...entries, { binding: 19, resource: { buffer: skyBuffer } }, ...(skyViewLut ? [
          { binding: 20, resource: skyFrameOwner.allocateSkyView(buffer) },
          { binding: 21, resource: skyViewSampler },
        ] : [])] });
      skyFrameOwner.register(group, { key: buffer, producerSceneBindGroup });
      return group;
    }

    function createProBufferBindGroups(proViews) {
      const groups = {};
      for (const passId of ALL_PASS_IDS) {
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
      return reflectionPassOrder.every((passId) => (skipGlossy && passId === 'glossy')
        || (skipSpecular && passId === 'specular')
        || (skipIndirect && passId === 'indirect') || Boolean(pipelines[passId]));
    }

    function getDispatchPlan(options = {}) {
      const { skipGlossy = false, skipIndirect = false, skipSpecular = false } = options;
      if (typeof skipGlossy !== 'boolean' || typeof skipIndirect !== 'boolean') throw new TypeError('Reflection demand must be boolean');
      validateSpecularBypass({ skipGlossy, skipIndirect, skipSpecular });
      const outputPassId = options.outputPassId || 'output';
      const effective = passIds => window.EngineReflectionDemand.foldColorPasses(passIds, { skipGlossy, skipIndirect })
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

    return {
      get pipelines() { return pipelines; },
      async prepareAerialField() {
        if (!worldGeometry || primaryWater || cooperativeAtmosphere || skyFrame || skyViewLut || reliefFrame) {
          throw Error('Aerial field QA requires ordinary clear dry-world atmosphere');
        }
        if (device.limits?.maxStorageTexturesPerShaderStage < 7) throw Error('Aerial field requires seven storage textures');
        if (!banks.has(false)) banks.set(false, makeBank(false));
        const bank = banks.get(false);
        await compilePass('aerialFieldProduce', { quiet: true }, bank);
        await compilePass('aerialFieldResolve', { quiet: true }, bank);
        requireBankOpen(bank);
      },
      setAerialFieldEnabled(enabled) {
        if (typeof enabled !== 'boolean') throw TypeError('Aerial field enabled must be boolean');
        requireBankOpen(activeBank);
        const clear = banks.get(false)?.pipelines;
        if (enabled && (!clear?.aerialFieldProduce || !clear.aerialFieldResolve)) throw Error('Aerial field is not ready');
        aerialFieldEnabled = enabled;
      },
      getAerialFieldRuntime(atmosphereEnabled = true, cloudsEnabled = activeBank.cloudTransport) {
        if (!aerialFieldEnabled || cloudsEnabled || !atmosphereEnabled) return null;
        const clear = banks.get(false)?.pipelines;
        if (!clear?.aerialFieldProduce || !clear.aerialFieldResolve) return null;
        return { producer: clear.aerialFieldProduce, resolve: clear.aerialFieldResolve,
          producerLayout: aerialFieldLayout('aerialFieldProduce'), resolveLayout: aerialFieldLayout('aerialFieldResolve') };
      },
      beginSkyFrame() { skyFrameOwner?.beginFrame(); },
      assertSkyFrameViewAvailable(group) { skyFrameOwner?.assertAvailable(group); },
      encodeSkyFrame(encoder, group) { skyFrameOwner?.encode(encoder, group); },
      setSkyViewInputs(group, data, versions) { skyFrameOwner?.setSkyViewInputs(group, data, versions?.terrain, versions?.relief); },
      afterSkyFrameSubmit(encoder) { skyFrameOwner?.afterSubmit(encoder); },
      abortSkyFrame(encoder) { skyFrameOwner?.abort(encoder); },
      disposeSkyFrame() { skyFrameOwner?.destroy(); },
      cooperativeAtmosphere,
      spatialAtmosphere,
      get cloudTransport() { return activeBank.cloudTransport; },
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
        return Promise.allSettled([cloudUpgrade, ...[...banks.values()].flatMap(bank => Object.values(bank.compilePromises))]);
      },
      corePassOrder: corePassOrder.slice(),
      reflectionPassOrder: reflectionPassOrder.slice(),
      getDispatchOrder,
      getDispatchPlan,
      compilePass,
      compileReflectionPasses,
      hasReflectionPasses,
      hasGlossyPass: () => Boolean(pipelines.glossy),
      hasIndirectPass: () => Boolean(pipelines.indirect),
      ensureOutputDof() {
        return compilePass('outputDof');
      },
      hasOutputDof() {
        return Boolean(pipelines.outputDof);
      },
      createSceneBindGroup,
      createProBufferBindGroups,
      createDirectTransportResources(targetWidth, targetHeight) {
        if (!transportGraphs.direct || !pipelines.direct) throw new Error('Direct transport pipelines not ready');
        return window.EngineWebGPUGlassTransport.createWebGPUTransport({ device, layouts: transportLayouts,
          stages: transports.direct.stages, label: 'direct',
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
          stages: SPECULAR_TRANSPORT_STAGES, label: 'specular',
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
