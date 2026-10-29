/**
 * Canonical ray-tracing pass layout for web + native.
 *
 * Pro Render pipeline:
 *   trace → direct → [glass → specular → glossy → indirect → atmosphere] → output
 */
(function () {
  const SHARED = [
    { fn: 'createRayHeaderWGSL', args: ['maxSpheres', 'worldGeometry'] },
    { fn: 'createRayIntersectionsWGSL', args: ['rayIntersectionsOptions'] },
    { fn: 'createRayWaterWGSL' },
  ];

  const SHADING = [
    { fn: 'createRayShadingWGSL' },
    { fn: 'createRayWaterTransportWGSL' },
  ];

  const PRO_BUFFER_COMMON = [{ fn: 'createRayProGBufferCommonWGSL' }];

  const MONOLITHIC_BODY = [
    { fn: 'createRayCharacterWGSL' },
    { fn: 'createRayStarsWGSL' },
    { fn: 'createRayAtmosphereWGSL' },
    { fn: 'createRayCloudsWGSL', args: ['cloudTransport'] },
    { fn: 'createRaySkyWGSL' },
    { fn: 'createRayLineLightsWGSL' },
    { fn: 'createRayBoxMaterialsWGSL' },
    { fn: 'createRaySceneWGSL' },
    { fn: 'createRayShadowSamplingWGSL' },
    { fn: 'createRayShadowLocalWGSL' },
    { fn: 'createRayLineLightShadingWGSL', args: ['lineLighting'] },
    { fn: 'createRayShadowDirectionalWGSL' },
    { fn: 'createRayAmbientWGSL' },
    ...SHADING,
    { fn: 'createRayLensWGSL' },
    { fn: 'createRayMotionWGSL' },
    { fn: 'createRayRenderWGSL' },
    { fn: 'createRayFragmentWGSL' },
  ];

  const SHADOWS = [
    { fn: 'createRayShadowSamplingWGSL' },
    { fn: 'createRayShadowLocalWGSL' },
    { fn: 'createRayLineLightShadingWGSL', args: ['lineLighting'] },
    { fn: 'createRayShadowDirectionalWGSL' },
  ];

  const SKY_STACK = [
    { fn: 'createRayAtmosphereWGSL' },
    { fn: 'createRayCloudsWGSL', args: ['cloudTransport'] },
    { fn: 'createRayStarsWGSL' },
    { fn: 'createRaySkyWGSL' },
  ];

  const TRACE_SCENE = [
    { fn: 'createRayCharacterWGSL' },
    { fn: 'createRaySceneWGSL' },
    { fn: 'createRayLineLightsWGSL' },
    { fn: 'createRayBoxMaterialsWGSL' },
  ];


  const PASSES = {
    monolithic: {
      status: 'active',
      stage: 'render',
      label: 'Standard Render',
      entryPoints: { vertex: 'vsMain', fragment: 'fsMain' },
      chunks: [...SHARED, ...MONOLITHIC_BODY],
    },
    trace: {
      status: 'active',
      stage: 'compute',
      label: 'Trace',
      entryPoints: { compute: 'traceMain' },
      chunks: [
        ...SHARED,
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferPrimaryWGSL' },
        { fn: 'createRayProGBufferStoreWGSL' },
        { fn: 'createRayCharacterWGSL' },
        { fn: 'createRayLineLightsWGSL' },
        { fn: 'createRayBoxMaterialsWGSL' },
        { fn: 'createRaySceneWGSL' },
        { fn: 'createRayPrimaryEntryWGSL' },
      ],
    },
    direct: {
      status: 'active',
      stage: 'compute',
      label: 'Direct lighting',
      entryPoints: { compute: 'directMain' },
      chunks: [
        ...SHARED,
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferShadeWGSL' },
        { fn: 'createRayProGBufferLoadWGSL' },
        { fn: 'createRayCharacterWGSL' },
        ...SKY_STACK,
        { fn: 'createRayLineLightsWGSL' },
        { fn: 'createRayBoxMaterialsWGSL' },
        { fn: 'createRaySceneWGSL' },
        { fn: 'createRayAmbientWGSL' },
        ...SHADING,
        ...SHADOWS,
        { fn: 'createRayShadeEntryWGSL' },
      ],
    },
    resolve: {
      status: 'active',
      stage: 'compute',
      label: 'Resolve',
      entryPoints: { compute: 'resolveMain' },
      chunks: [
        { fn: 'createRayHeaderWGSL', args: ['maxSpheres', 'worldGeometry'] },
        { fn: 'createRayIntersectionsWGSL', args: ['rayIntersectionsOptions'] },
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferEffectsWGSL' },
        { fn: 'createRayResolveEntryWGSL' },
      ],
    },
    glass: {
      status: 'active',
      stage: 'compute',
      label: 'Glass',
      entryPoints: { compute: 'glassMain' },
      chunks: [
        ...SHARED,
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferGlassWGSL' },
        { fn: 'createRayProGBufferLoadWGSL' },
        ...TRACE_SCENE,
        ...SKY_STACK,
        { fn: 'createRayAmbientWGSL' },
        ...SHADING,
        ...SHADOWS,
        { fn: 'createRayGlassEntryWGSL' },
      ],
    },
    specular: {
      status: 'active',
      stage: 'compute',
      label: 'Specular reflections',
      entryPoints: { compute: 'specularMain' },
      chunks: [
        ...SHARED,
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferSpecularWGSL' },
        { fn: 'createRayProGBufferLoadWGSL' },
        ...TRACE_SCENE,
        ...SKY_STACK,
        { fn: 'createRayAmbientWGSL' },
        ...SHADING,
        ...SHADOWS,
        { fn: 'createRayProEffectsReflectWGSL' },
        { fn: 'createRaySpecularEntryWGSL' },
      ],
    },
    glossy: {
      status: 'active',
      stage: 'compute',
      label: 'Glossy reflections',
      entryPoints: { compute: 'glossyMain' },
      chunks: [
        ...SHARED,
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferGlossyWGSL' },
        { fn: 'createRayProGBufferLoadWGSL' },
        ...TRACE_SCENE,
        ...SKY_STACK,
        { fn: 'createRayAmbientWGSL' },
        ...SHADING,
        ...SHADOWS,
        { fn: 'createRayProEffectsReflectWGSL' },
        { fn: 'createRayGlossyEntryWGSL' },
      ],
    },
    indirect: {
      status: 'active',
      stage: 'compute',
      label: 'Indirect lighting',
      entryPoints: { compute: 'indirectMain' },
      chunks: [
        ...SHARED,
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferIndirectWGSL' },
        { fn: 'createRayProGBufferLoadWGSL' },
        ...TRACE_SCENE,
        ...SKY_STACK,
        { fn: 'createRayAmbientWGSL' },
        ...SHADING,
        ...SHADOWS,
        { fn: 'createRayIndirectEntryWGSL' },
      ],
    },
    atmosphere: {
      status: 'active',
      stage: 'compute',
      label: 'Atmosphere',
      entryPoints: { compute: 'atmosphereMain' },
      chunks: [
        ...SHARED,
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferEffectsAtmosWGSL' },
        { fn: 'createRayProGBufferLoadWGSL' },
        ...SKY_STACK,
        { fn: 'createRayProEffectsAtmosWGSL' },
        { fn: 'createRayEffectsAtmosEntryWGSL', args: ['primarySkyDeferred'] },
      ],
    },
    output: {
      status: 'active',
      stage: 'compute',
      label: 'Output',
      entryPoints: { compute: 'outputMain' },
      chunks: [
        ...SHARED,
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferFinishWGSL' },
        { fn: 'createRayProGBufferLoadWGSL' },
        { fn: 'createRayStarsWGSL' },
        { fn: 'createRayLensWGSL' },
        { fn: 'createRayMotionWGSL' },
        { fn: 'createRayFinishToneWGSL' },
        { fn: 'createRayFocusMetadataWGSL' },
        { fn: 'createRayFinishFastEntryWGSL' },
      ],
    },
    outputDof: {
      status: 'active',
      stage: 'compute',
      label: 'Output · depth of field',
      entryPoints: { compute: 'outputDofMain' },
      chunks: [
        ...SHARED,
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferFinishWGSL' },
        { fn: 'createRayProGBufferLoadWGSL' },
        { fn: 'createRayStarsWGSL' },
        { fn: 'createRayLensWGSL' },
        { fn: 'createRayMotionWGSL' },
        { fn: 'createRayFinishToneWGSL' },
        { fn: 'createRayFocusMetadataWGSL' },
        { fn: 'createRayFinishDofWGSL' },
      ],
    },
  };

  PASSES.focusMetadata = {
    status: 'active', stage: 'compute', label: 'Primary focus metadata',
    entryPoints: { compute: 'focusMetadataMain' },
    chunks: [
      { fn: 'createRayHeaderWGSL', args: ['maxSpheres', 'worldGeometry'] },
      { fn: 'createRayIntersectionsWGSL', args: ['rayIntersectionsOptions'] },
      ...PRO_BUFFER_COMMON,
      { fn: 'createRayProGBufferFocusWGSL' },
      { fn: 'createRayProGBufferLoadWGSL' },
      { fn: 'createRayMotionWGSL' },
      { fn: 'createRayFocusMetadataWGSL' },
      { fn: 'createRayFocusMetadataEntryWGSL' },
    ],
  };
  const PRO_RENDER_AUXILIARY_ORDER = ['focusMetadata'];
  const PRO_RENDER_CORE_ORDER = ['trace', 'direct', 'resolve', 'output'];
  const DIRECT_TRANSPORT_STAGES = Object.freeze([
    Object.freeze({ id: 'directPrepare', file: 'direct-prepare.wgsl', readonly: false }),
    Object.freeze({ id: 'directLighting', file: 'direct-lighting.wgsl', readonly: false }),
    Object.freeze({ id: 'directSolarVisibility', file: 'direct-solar-visibility.wgsl', readonly: false }),
    Object.freeze({ id: 'directSolarLighting', file: 'direct-solar-lighting.wgsl', readonly: false }),
    Object.freeze({ id: 'directCompose', file: 'direct-compose.wgsl', readonly: true }),
  ]);
  function getDirectTransportStages(params) {
    const enabled = params?.skyWavefront === undefined ? false : params.skyWavefront;
    if (typeof enabled !== 'boolean') throw TypeError('skyWavefront must be boolean');
    if (!enabled) return DIRECT_TRANSPORT_STAGES;
    if (params?.worldGeometry !== true || params?.primaryWater !== false
      || params?.skyFrame === true || params?.skyViewLut === true || params?.cooperativeAtmosphere === true
      || params?.primarySkyDeferred === true) throw TypeError('Sky wavefront requires an ordinary dry world');
    const stages = window.EngineDirectSkyWavefront?.STAGES;
    if (!stages) throw Error('Shared sky wavefront builder missing');
    return stages;
  }
  const GLASS_TRANSPORT_STAGES = Object.freeze([
    Object.freeze({ id: 'glassPrepare', file: 'glass-prepare.wgsl', readonly: false }),
    Object.freeze({ id: 'glassExpand', file: 'glass-expand.wgsl', readonly: false }),
    Object.freeze({ id: 'glassLighting', file: 'glass-lighting.wgsl', readonly: false, workgroupsZ: 12 }),
    Object.freeze({ id: 'glassSolarLighting', file: 'glass-solar-lighting.wgsl', readonly: false, workgroupsZ: 12 }),
    Object.freeze({ id: 'glassCompose', file: 'glass-compose.wgsl', readonly: true }),
  ]);
  const GLASS_SKY_TRANSPORT_STAGES = Object.freeze([
    ...GLASS_TRANSPORT_STAGES.slice(0, 3),
    Object.freeze({ id: 'glassSkyLighting', file: 'glass-sky-lighting.wgsl', readonly: false, workgroupsZ: 12 }),
    ...GLASS_TRANSPORT_STAGES.slice(3),
  ]);
  const dryGlassStages = stages => Object.freeze(stages.map(stage => stage.workgroupsZ === 12
    ? Object.freeze({ ...stage, workgroupsZ: 3 }) : stage));
  const DRY_GLASS_TRANSPORT_STAGES = dryGlassStages(GLASS_TRANSPORT_STAGES);
  const DRY_GLASS_SKY_TRANSPORT_STAGES = dryGlassStages(GLASS_SKY_TRANSPORT_STAGES);
  function getGlassTransportStages(params) {
    const enabled = params?.glassSkyStage === undefined ? false : params.glassSkyStage;
    const visibility = params?.glassSolarVisibilityStage === undefined ? false : params.glassSolarVisibilityStage;
    if (typeof visibility !== 'boolean') throw new TypeError('glassSolarVisibilityStage must be boolean');
    if (typeof enabled !== 'boolean') throw new TypeError('glassSkyStage must be boolean');
    if (enabled && params?.primaryWater !== false) throw new Error('Glass sky candidate requires explicit primaryWater=false');
    const stages = params?.primaryWater === false
      ? enabled ? DRY_GLASS_SKY_TRANSPORT_STAGES : DRY_GLASS_TRANSPORT_STAGES : GLASS_TRANSPORT_STAGES;
    if (!visibility) return stages;
    return Object.freeze(stages.flatMap(stage => stage.id === 'glassSolarLighting' ? [
      Object.freeze({ id: 'glassSolarVisibility', file: 'glass-solar-visibility.wgsl',
        readonly: false, workgroupsZ: stage.workgroupsZ }), stage,
    ] : [stage]));
  }
  const SPECULAR_TRANSPORT_STAGES = Object.freeze([
    Object.freeze({ id: 'specularPrepare', file: 'specular-prepare.wgsl', readonly: false }),
    Object.freeze({ id: 'specularExpand', file: 'specular-expand.wgsl', readonly: false }),
    Object.freeze({ id: 'specularLighting', file: 'specular-lighting.wgsl', readonly: false, workgroupsZ: 4 }),
    Object.freeze({ id: 'specularSolarLighting', file: 'specular-solar-lighting.wgsl', readonly: false, workgroupsZ: 4 }),
    Object.freeze({ id: 'specularCompose', file: 'specular-compose.wgsl', readonly: true }),
  ]);
  const GLOSSY_TRANSPORT_STAGES = Object.freeze([
    Object.freeze({ id: 'glossyPrepare', file: 'glossy-prepare.wgsl', readonly: false, workgroupsZ: 1 }),
    Object.freeze({ id: 'glossyCenter', file: 'glossy-center.wgsl', readonly: false, workgroupsZ: 1 }),
    Object.freeze({ id: 'glossyRays', file: 'glossy-rays.wgsl', readonly: false, workgroupsZ: 5 }),
    Object.freeze({ id: 'glossyExpand', file: 'glossy-expand.wgsl', readonly: false, workgroupsZ: 6 }),
    Object.freeze({ id: 'glossyLighting', file: 'glossy-lighting.wgsl', readonly: false, workgroupsZ: 12 }),
    Object.freeze({ id: 'glossyCompose', file: 'glossy-compose.wgsl', readonly: true, workgroupsZ: 1 }),
  ]);
  const PRO_RENDER_REFLECTION_ORDER = ['glass', 'specular', 'glossy', 'indirect', 'atmosphere'];
  const PRO_RENDER_OPTIONAL_ORDER = ['outputDof'];
  const PRO_RENDER_PASS_ORDER = [
    ...PRO_RENDER_CORE_ORDER,
    ...PRO_RENDER_REFLECTION_ORDER,
    ...PRO_RENDER_OPTIONAL_ORDER,
  ];

  function invokeChunk(ray, chunk, params) {
    const name = chunk.fn === 'createRaySkyWGSL' && params?.skyFrame === true
      ? 'createSkyFrameConsumerWGSL' : chunk.fn;
    const fn = ray[name];
    if (typeof fn !== 'function') {
      throw new Error(`Ray shader chunk missing: ${name}`);
    }
    const args = (chunk.args || []).map((key) => params[key]);
    const source = fn(...args);
    return chunk.fn === 'createRaySkyWGSL' && params?.skyViewLut === true
      ? ray.createSkyViewLutConsumerWGSL(source) : source;
  }

  // Continuation-generator inputs deliberately retain uncalled wrapper bodies.
  const SIMPLE_COMPUTE_PASSES = new Set(['trace', 'resolve', 'output', 'outputDof', 'indirect', 'atmosphere']);

  // Only dry world profiles guarantee a terminal atmosphere pass on both
  // hosts. Lab and water/underwater topologies retain the original sky owner.
  function primarySkyDeferred(params) {
    if (params?.primarySkyDeferred !== undefined && typeof params.primarySkyDeferred !== 'boolean') {
      throw TypeError('primarySkyDeferred must be boolean');
    }
    // Experimental assembly only: ordinary cold compilation regressed when
    // both integrations were inlined into one atmosphere module.
    if (params?.cooperativeAtmosphere !== undefined && typeof params.cooperativeAtmosphere !== 'boolean') {
      throw TypeError('cooperativeAtmosphere must be boolean');
    }
    if (params?.cooperativeAtmosphere === true && (params?.worldGeometry !== true || params?.primaryWater !== false)) {
      throw TypeError('Cooperative atmosphere requires dry-world capabilities');
    }
    return (params?.primarySkyDeferred === true || params?.cooperativeAtmosphere === true)
      && params?.worldGeometry === true && params?.primaryWater === false;
  }

  function buildRayPassWGSL(ray, passId, params) {
    if (params?.spatialAtmosphere !== undefined && typeof params.spatialAtmosphere !== 'boolean') throw TypeError('spatialAtmosphere must be boolean');
    if (params?.spatialAtmosphere === true && params.cooperativeAtmosphere !== true) throw TypeError('Spatial atmosphere requires cooperative atmosphere');
    if (params?.reliefFrame !== undefined && typeof params.reliefFrame !== 'boolean') throw TypeError('reliefFrame must be boolean');
    if (params?.reliefFrame === true && (params.skyFrame !== true || params.globalRelief !== true)) {
      throw TypeError('ReliefFrame requires per-view SkyFrame and global relief');
    }
    if (params?.skyViewLut !== undefined && typeof params.skyViewLut !== 'boolean') throw TypeError('skyViewLut must be boolean');
    if (params?.skyViewLut === true && params?.skyFrame !== true) throw TypeError('SkyView LUT requires per-view SkyFrame ownership');
    if (params?.skyFrame !== undefined && typeof params.skyFrame !== 'boolean') throw TypeError('skyFrame must be boolean');
    if (params?.skyFrame === true && (params.worldGeometry !== true || params.primaryWater !== false || params.cooperativeAtmosphere === true)) {
      throw TypeError('SkyFrame requires a non-cooperative dry world');
    }
    const pass = PASSES[passId];
    if (!pass) {
      throw new Error(`Unknown ray pass: ${passId}`);
    }
    if (pass.status !== 'active') {
      throw new Error(`Ray pass "${passId}" is not active yet (${pass.status})`);
    }
    const resolvedParams={...params,primarySkyDeferred:primarySkyDeferred(params),rayIntersectionsOptions:{worldGeometry:params?.worldGeometry,globalRelief:params?.globalRelief}};
    let source = pass.chunks.map((chunk) => invokeChunk(ray, chunk, resolvedParams)).join('\n');
    if (params?.reliefFrame === true) source = ray.createReliefFrameConsumerWGSL(source);
    if (passId === 'atmosphere' && params?.cooperativeAtmosphere === true) {
      const composite = ray.createAtmosphereCooperativeCompositePassWGSL(source,
        { worldGeometry: true, primaryWater: false, clouds: false, primarySkyDeferred: true });
      if (params?.spatialAtmosphere === true) {
        const transform = window.EngineAtmosphereSpatialLayout?.transformAtmosphereSpatialLayout;
        if (typeof transform !== 'function') throw Error('Spatial atmosphere layout owner missing');
        return transform(composite);
      }
      return composite;
    }
    if (SIMPLE_COMPUTE_PASSES.has(passId) && params?.pruneStageFunctions !== false) {
      const select = window.EngineWgslModuleSelector?.selectStageModuleSource;
      if (typeof select !== 'function') throw new Error('Shared primary module selector missing');
      return select(source, pass.entryPoints.compute);
    }
    return source;
  }

  function listRayPasses() {
    return Object.entries(PASSES).map(([id, pass]) => ({
      id,
      status: pass.status,
      stage: pass.stage,
      label: pass.label,
      entryPoints: pass.entryPoints,
      chunkCount: pass.chunks.length,
    }));
  }

  function finalizeStageGraph(transport, params) {
    if (params?.pruneStageFunctions === false) return transport;
    const select = window.EngineWgslModuleSelector?.selectStageModuleSource;
    if (typeof select !== 'function') throw new Error('Shared stage module selector missing');
    return { ...transport, files: Object.fromEntries(Object.entries(transport.files)
      .map(([file, source]) => [file, select(source, transport.manifest.entryPoint)])) };
  }

  function buildGlassTransportWGSL(ray, params) {
    const stages = getGlassTransportStages(params);
    const builder = window.EngineGlassTransportBuilder;
    if (!builder?.generateGlassContinuations || typeof ray.createTiledGlassTransport !== 'function') {
      throw new Error('Shared glass transport builder missing');
    }
    const graph = ray.createTiledGlassTransport(builder.generateGlassContinuations(
      buildRayPassWGSL(ray, 'glass', params), { primaryWater: params?.primaryWater }));
    const split = window.EngineLightingStageBuilder.splitLightingStage(graph, 'glass');
    const compact = params?.primaryWater === false ? builder.compactOpaqueGlassTransport(split) : split;
    const selectedGraph = params?.glassSkyStage === true
      ? window.EngineLightingStageBuilder.splitGlassSkyStage(compact) : compact;
    const finalGraph = params?.glassSolarVisibilityStage === true
      ? window.EngineLightingStageBuilder.splitGlassSolarVisibility(selectedGraph) : selectedGraph;
    if (Object.keys(finalGraph.files).join() !== stages.map(stage => stage.file).join()) {
      throw new Error('Glass generated stages do not match dispatch descriptors');
    }
    return finalizeStageGraph(finalGraph, params);
  }

  function buildSpecularTransportWGSL(ray, params) {
    const builder = window.EngineSpecularTransportBuilder;
    if (!builder?.generateSpecularContinuations || !builder?.createTiledSpecularTransport) {
      throw new Error('Shared specular transport builder missing');
    }
    const graph = builder.createTiledSpecularTransport(builder.generateSpecularContinuations(
      buildRayPassWGSL(ray, 'specular', params), { primaryWater: params?.primaryWater }));
    const split = window.EngineLightingStageBuilder.splitLightingStage(graph, 'specular');
    return finalizeStageGraph(params?.primaryWater === false ? builder.compactOpaqueSpecularTransport(split) : split, params);
  }

  function buildDirectTransportWGSL(ray, params) {
    getDirectTransportStages(params);
    const builder = window.EngineDirectTransportBuilder;
    if (!builder?.generateDirectContinuations || !builder?.createTiledDirectTransport) {
      throw new Error('Shared direct transport builder missing');
    }
    const graph = builder.createTiledDirectTransport(builder.generateDirectContinuations(
      buildRayPassWGSL(ray, 'direct', params), { primaryWater: params?.primaryWater }));
    const lighting = window.EngineLightingStageBuilder;
    const split = lighting.splitSolarVisibility(lighting.splitLightingStage(graph, 'direct'), 'direct');
    const compact = params?.primaryWater === false ? builder.compactOpaqueDirectTransport(split,
      { primarySkyDeferred: primarySkyDeferred(params) }) : split;
    const selected = params?.skyWavefront === true ? window.EngineDirectSkyWavefront.extend(compact, ray,
      { cloudTransport: params?.cloudTransport !== false }) : compact;
    return finalizeStageGraph(selected, params);
  }

  function buildGlossyTransportWGSL(ray, params) {
    const builder = window.EngineGlossyTransportBuilder;
    if (!builder?.generateGlossyContinuations || !builder?.createTiledGlossyTransport) {
      throw new Error('Shared glossy transport builder missing');
    }
    const transport = builder.createTiledGlossyTransport(builder.generateGlossyContinuations(buildRayPassWGSL(ray, 'glossy', params)));
    for (const [index, stage] of GLOSSY_TRANSPORT_STAGES.entries()) {
      const phase = transport.manifest.stageOrder[index];
      if (transport.manifest.dispatchWorkgroupsZ[phase] !== stage.workgroupsZ) {
        throw new Error(`Glossy transport dispatch contract mismatch: ${stage.id}`);
      }
    }
    return finalizeStageGraph(transport, params);
  }

  window.EngineRayPassManifest = {
    PASSES,
    DIRECT_TRANSPORT_STAGES,
    getDirectTransportStages,
    GLASS_TRANSPORT_STAGES,
    getGlassTransportStages,
    SPECULAR_TRANSPORT_STAGES,
    GLOSSY_TRANSPORT_STAGES,
    PRO_RENDER_PASS_ORDER,
    PRO_RENDER_AUXILIARY_ORDER,
    PRO_RENDER_CORE_ORDER,
    PRO_RENDER_REFLECTION_ORDER,
    PRO_RENDER_OPTIONAL_ORDER,
    SHARED,
    buildRayPassWGSL,
    buildGlassTransportWGSL,
    buildSpecularTransportWGSL,
    buildDirectTransportWGSL,
    buildGlossyTransportWGSL,
    listRayPasses,
  };
})();
