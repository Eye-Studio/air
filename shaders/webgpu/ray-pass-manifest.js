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
    { fn: 'createRayShadingWGSL', args: ['shadingOptions'] },
    { fn: 'createRayWaterTransportWGSL' },
  ];

  const PRO_BUFFER_COMMON = [{ fn: 'createRayProGBufferCommonWGSL' }];

  const MONOLITHIC_BODY = [
    { fn: 'createRayCharacterWGSL' },
    { fn: 'createRayStarsWGSL' },
    { fn: 'createRayAtmosphereWGSL', args: ['atmosphereOptions'] },
    { fn: 'createRayCloudsWGSL', args: ['cloudTransport'] },
    { fn: 'createRaySkyWGSL', args: ['skyOptions'] },
    { fn: 'createRayLineLightsWGSL' },
    { fn: 'createRayBoxMaterialsWGSL' },
    { fn: 'createRaySceneWGSL', args: ['sceneOptions'] },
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
    { fn: 'createRayAtmosphereWGSL', args: ['atmosphereOptions'] },
    { fn: 'createRayCloudsWGSL', args: ['cloudTransport'] },
    { fn: 'createRayStarsWGSL' },
    { fn: 'createRaySkyWGSL', args: ['skyOptions'] },
  ];

  const TRACE_SCENE = [
    { fn: 'createRayCharacterWGSL' },
    { fn: 'createRaySceneWGSL', args: ['sceneOptions'] },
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
        { fn: 'createRaySceneWGSL', args: ['sceneOptions'] },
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
        { fn: 'createRaySceneWGSL', args: ['sceneOptions'] },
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
    preview: {
      status: 'active',
      stage: 'compute',
      label: 'Primary albedo preview (not final shading)',
      entryPoints: { compute: 'previewMain' },
      chunks: [
        { fn: 'createRayHeaderWGSL', args: ['maxSpheres', 'worldGeometry'] },
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferEffectsWGSL' },
        { fn: 'createRayPreviewEntryWGSL' },
      ],
    },
    transmissionFallback: {
      status: 'active',
      stage: 'compute',
      label: 'Primary transmission pending (opaque fallback)',
      entryPoints: { compute: 'transmissionFallbackMain' },
      chunks: [
        { fn: 'createRayHeaderWGSL', args: ['maxSpheres', 'worldGeometry'] },
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferEffectsReflectWGSL' },
        { fn: 'createRayTransmissionFallbackEntryWGSL' },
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
    if (typeof enabled !== 'boolean') throw new TypeError('glassSkyStage must be boolean');
    if (enabled && params?.primaryWater !== false) throw new Error('Glass sky candidate requires explicit primaryWater=false');
    if (params?.primaryWater === false) return enabled ? DRY_GLASS_SKY_TRANSPORT_STAGES : DRY_GLASS_TRANSPORT_STAGES;
    return GLASS_TRANSPORT_STAGES;
  }
  const SPECULAR_TRANSPORT_STAGES = Object.freeze([
    Object.freeze({ id: 'specularPrepare', file: 'specular-prepare.wgsl', readonly: false }),
    Object.freeze({ id: 'specularExpand', file: 'specular-expand.wgsl', readonly: false }),
    Object.freeze({ id: 'specularLighting', file: 'specular-lighting.wgsl', readonly: false, workgroupsZ: 4 }),
    Object.freeze({ id: 'specularSolarLighting', file: 'specular-solar-lighting.wgsl', readonly: false, workgroupsZ: 4 }),
    Object.freeze({ id: 'specularCompose', file: 'specular-compose.wgsl', readonly: true }),
  ]);
  const DRY_SPECULAR_TRANSPORT_STAGES = Object.freeze(SPECULAR_TRANSPORT_STAGES.map(stage =>
    stage.workgroupsZ === 4 ? Object.freeze({ ...stage, workgroupsZ: 1 }) : stage));
  function getSpecularTransportStages(params) {
    const primaryWater = params?.primaryWater;
    if (primaryWater !== undefined && typeof primaryWater !== 'boolean')
      throw new TypeError('Specular primaryWater must be boolean');
    return primaryWater === false ? DRY_SPECULAR_TRANSPORT_STAGES : SPECULAR_TRANSPORT_STAGES;
  }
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
    const fn = ray[chunk.fn];
    if (typeof fn !== 'function') {
      throw new Error(`Ray shader chunk missing: ${chunk.fn}`);
    }
    const args = (chunk.args || []).map((key) => params[key]);
    return fn(...args);
  }

  // Continuation-generator inputs deliberately retain uncalled wrapper bodies.
  const SIMPLE_COMPUTE_PASSES = new Set(['trace', 'resolve', 'preview', 'transmissionFallback', 'output', 'outputDof', 'indirect', 'atmosphere']);
  // These entries consume existing frame targets, never intersect terrain.
  const POST_TARGET_PASSES = new Set(['resolve', 'output', 'outputDof']);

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
    validateReliefSourceCapability(params);
    if (params?.orbitalGeometry !== undefined && typeof params.orbitalGeometry !== 'boolean') {
      throw TypeError('orbitalGeometry must be boolean');
    }
    if (params?.pointDiffuseSky !== undefined && typeof params.pointDiffuseSky !== 'boolean') {
      throw TypeError('pointDiffuseSky must be boolean');
    }
    if (params?.physicalIndirect !== undefined && typeof params.physicalIndirect !== 'boolean') {
      throw TypeError('physicalIndirect must be boolean');
    }
    if (params?.renderSampleTick !== undefined && typeof params.renderSampleTick !== 'boolean') {
      throw TypeError('renderSampleTick must be boolean');
    }
    if (params?.globalRelief !== undefined && typeof params.globalRelief !== 'boolean') {
      throw TypeError('globalRelief must be boolean');
    }
    const pass = PASSES[passId];
    if (!pass) {
      throw new Error(`Unknown ray pass: ${passId}`);
    }
    if (pass.status !== 'active') {
      throw new Error(`Ray pass "${passId}" is not active yet (${pass.status})`);
    }
    if (params?.proPrimarySkyMiss && params?.cooperativeAtmosphere) throw TypeError('Pro primary sky requires scalar primary ownership');
    const pointDiffuseSky = passId === 'indirect' && params?.pointDiffuseSky !== false;
    const resolvedParams = {
      ...params,
      sceneOptions: { orbitalGeometry: params?.orbitalGeometry !== false },
      primarySkyDeferred: primarySkyDeferred(params),
      atmosphereOptions: { pointDiffuseSky },
      shadingOptions: { pointDiffuseSky, physicalIndirect: passId === 'indirect' && params?.physicalIndirect !== false,
        renderSampleTick: passId === 'indirect' && params?.renderSampleTick !== false },
      skyOptions: { proPrimarySkyMiss: passId === 'direct' && params?.proPrimarySkyMiss === true, pointDiffuseSky },
      rayIntersectionsOptions: {
        worldGeometry: params?.worldGeometry,
        globalRelief: POST_TARGET_PASSES.has(passId) ? false : params?.globalRelief,
      },
    };
    const assembled = pass.chunks.map((chunk) => invokeChunk(ray, chunk, resolvedParams)).join('\n');
    const source = assembled;
    if (passId === 'atmosphere' && params?.cooperativeAtmosphere === true) {
      const composite = ray.createAtmosphereCooperativeCompositePassWGSL(source,
        { worldGeometry: true, primaryWater: false, clouds: false, primarySkyDeferred: true });
      return finalizePointSampleFusion(selectReliefSourceCapability(composite, params, pass.entryPoints.compute), params);
    }
    if (SIMPLE_COMPUTE_PASSES.has(passId) && params?.pruneStageFunctions !== false) {
      const select = window.EngineWgslModuleSelector?.selectStageModuleSource;
      if (typeof select !== 'function') throw new Error('Shared primary module selector missing');
      return finalizePointSampleFusion(selectReliefSourceCapability(select(source, pass.entryPoints.compute), params, pass.entryPoints.compute), params);
    }
    return SIMPLE_COMPUTE_PASSES.has(passId) ? finalizePointSampleFusion(applyReliefSourceCapability(source, params), params) : source;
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
    validateReliefSourceCapability(params);
    const specialized = ['overview-v1', 'regional-v1', 'single-point-v3', 'point-pair-v3-v4'].includes(params?.reliefSourceCapability);
    if (params?.pruneStageFunctions === false) return specialized ? { ...transport,
      files: Object.fromEntries(Object.entries(transport.files).map(([file, source]) =>
        [file, finalizePointSampleFusion(applyReliefSourceCapability(source, params), params, file)])) } : transport;
    const select = window.EngineWgslModuleSelector?.selectStageModuleSource;
    if (typeof select !== 'function') throw new Error('Shared stage module selector missing');
    return { ...transport, files: Object.fromEntries(Object.entries(transport.files)
      .map(([file, source]) => [file, finalizePointSampleFusion(selectReliefSourceCapability(select(source, transport.manifest.entryPoint), params, transport.manifest.entryPoint), params, file)])) };
  }

  function validateReliefSourceCapability(params) {
    if (params?.globalSupportStep !== undefined && typeof params.globalSupportStep !== 'boolean') {
      throw TypeError('Global support step must be boolean');
    }
    if (params?.globalSupportStep === true && (params.pointSampleFusion !== true
        || params.reliefSourceCapability !== 'single-point-v3')) {
      throw TypeError('Global support step requires fused single-point-v3 relief');
    }
    if (params?.regionalParentElision !== undefined && typeof params.regionalParentElision !== 'boolean') {
      throw TypeError('Regional parent elision must be boolean');
    }
    if (params?.pointParentElision !== undefined && typeof params.pointParentElision !== 'boolean') {
      throw TypeError('Point parent elision must be boolean');
    }
    const capability = params?.reliefSourceCapability ?? 'full';
    if (!['full', 'overview-v1', 'regional-v1', 'single-point-v3', 'point-pair-v3-v4'].includes(capability)
        || capability !== 'full' && (params?.globalRelief !== true || params?.worldGeometry !== true)) {
      throw TypeError('Relief source capability requires a compatible world graph');
    }
    if (params?.pointSampleFusion === true && (capability !== 'single-point-v3'
        || params.primaryWater !== false || params.cloudTransport !== false)) {
      throw TypeError('Point sample fusion requires clear dry single-point relief');
    }
  }

  function finalizePointSampleFusion(source, params, file) {
    if (params?.pointSampleFusion !== true || !source.includes('fn globalReliefTraceSample(')) return source;
    const fuse = window.EnginePointSampleFusion?.fuseSinglePointTraceSample;
    const range = window.EngineWgslModuleSelector?.functionRange;
    if (typeof fuse !== 'function' || typeof range !== 'function') throw Error('Shared point sample fusion generator missing');
    // Continuation and directional rewrites must finish before pinned function fusion.
    let fused = fuse(source, range, { parentElision: params.pointParentElision !== false });
    // Other passes regress: only the measured Expand graph admits this rewrite.
    if (file === 'specular-expand.wgsl' && params.regionalParentElision !== false) {
      const elide = window.EnginePointSampleFusion?.elideRegionalCoarseParent;
      if (typeof elide !== 'function') throw Error('Shared regional parent elision generator missing');
      fused = elide(fused, range);
    }
    // Apply once to final modules, never to continuation-generator inputs.
    if (params?.globalSupportStep !== true || !fused.includes('fn intersectGlobalReliefDistance(')) return fused;
    const step = window.EngineGlobalSupportStep?.useGlobalSupportStep;
    if (typeof step !== 'function') throw Error('Shared global support step policy missing');
    return step(fused, range);
  }

  function applyReliefSourceCapability(source, params) {
    const capability = params?.reliefSourceCapability;
    if (!['overview-v1', 'regional-v1', 'single-point-v3', 'point-pair-v3-v4'].includes(capability) || !source.includes('fn globalReliefHeaderOk(')) return source;
    const specialize = capability === 'overview-v1'
      ? window.EngineOverviewReliefSource?.specializeOverviewReliefSource
      : capability === 'regional-v1'
        ? window.EngineRegionalReliefSource?.specializeRegionalReliefSource
      : capability === 'single-point-v3'
        ? window.EngineSinglePointReliefSource?.specializeSinglePointReliefSource
        : window.EnginePointPairReliefSource?.specializePointPairReliefSource;
    const range = window.EngineWgslModuleSelector?.functionRange;
    if (typeof specialize !== 'function' || typeof range !== 'function') throw Error('Shared ' + capability + ' relief source generator missing');
    return specialize(source, range);
  }

  function selectReliefSourceCapability(source, params, entryPoint) {
    const changed = applyReliefSourceCapability(source, params);
    return changed === source ? source : window.EngineWgslModuleSelector.selectStageModuleSource(changed, entryPoint);
  }

  const DIRECT_LIGHTING_LINE_SHADOW_LOOP_BEFORE = `      } else if (u.flags0.z > 1.5) {
      let q0 = a + ba * 0.18;
      let q1 = a + ba * 0.50;
      let q2 = a + ba * 0.82;
      visibility = (lineLightSampleVisibility(pos, normal, q0) +
        lineLightSampleVisibility(pos, normal, q1) +
        lineLightSampleVisibility(pos, normal, q2)) / 3.0;
    } else {
      visibility = lineLightSampleVisibility(pos, normal, closest);
    }`;
  const DIRECT_LIGHTING_LINE_SHADOW_LOOP_AFTER = `      } else {
        let multiSample = u.flags0.z > 1.5;
        let sampleCount = select(1u, 3u, multiSample);
        var visSum = 0.0;
        for (var si = 0u; si < sampleCount; si = si + 1u) {
          let t = select(0.82, select(0.50, 0.18, si == 0u), si <= 1u);
          let samplePos = select(closest, a + ba * t, multiSample);
          visSum = visSum + lineLightSampleVisibility(pos, normal, samplePos);
        }
        visibility = visSum / f32(sampleCount);
      }`;

  function readDirectLightingLineShadowLoop(params) {
    const enabled = params?.directLightingLineShadowLoop;
    if (enabled === undefined) return false;
    if (typeof enabled !== 'boolean') throw new TypeError('directLightingLineShadowLoop must be boolean');
    return enabled;
  }

  function applyDirectLightingLineShadowLoop(source) {
    const range = window.EngineWgslModuleSelector?.functionRange;
    if (typeof range !== 'function') throw new Error('Shared stage module selector missing');
    if (!source.includes('fn lineLightIrradiance(')) return source;
    const fn = range(source, 'lineLightIrradiance');
    if (fn.text.includes('let multiSample = u.flags0.z > 1.5')) {
      throw new Error('Direct lighting line-shadow loop already applied');
    }
    if (!fn.text.includes(DIRECT_LIGHTING_LINE_SHADOW_LOOP_BEFORE)) {
      throw new Error('Direct lighting line-shadow loop requires canonical lineLightIrradiance visibility branch');
    }
    const patched = fn.text.replace(DIRECT_LIGHTING_LINE_SHADOW_LOOP_BEFORE, DIRECT_LIGHTING_LINE_SHADOW_LOOP_AFTER);
    return source.slice(0, fn.start) + patched + source.slice(fn.end);
  }

  function readSpecularLightingLineShadowLoop(params) {
    const enabled = params?.specularLightingLineShadowLoop;
    if (enabled === undefined) return false;
    if (typeof enabled !== 'boolean') throw new TypeError('specularLightingLineShadowLoop must be boolean');
    return enabled;
  }

  function applyDirectLightingBuilderQa(transport, params) {
    if (!readDirectLightingLineShadowLoop(params)) return transport;
    const file = 'direct-lighting.wgsl';
    const current = transport.files?.[file];
    if (typeof current !== 'string') throw new Error('Direct lighting stage missing');
    const next = applyDirectLightingLineShadowLoop(current);
    return next === current ? transport : { ...transport, files: { ...transport.files, [file]: next } };
  }

  function applySpecularLightingBuilderQa(transport, params) {
    if (!readSpecularLightingLineShadowLoop(params)) return transport;
    const file = 'specular-lighting.wgsl';
    const current = transport.files?.[file];
    if (typeof current !== 'string') throw new Error('Specular lighting stage missing');
    const next = applyDirectLightingLineShadowLoop(current);
    return next === current ? transport : { ...transport, files: { ...transport.files, [file]: next } };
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
    const selectedGraph = stages === DRY_GLASS_SKY_TRANSPORT_STAGES
      ? window.EngineLightingStageBuilder.splitGlassSkyStage(compact) : compact;
    return finalizeStageGraph(selectedGraph, params);
  }

  function buildSpecularTransportWGSL(ray, params) {
    const builder = window.EngineSpecularTransportBuilder;
    if (!builder?.generateSpecularContinuations || !builder?.createTiledSpecularTransport) {
      throw new Error('Shared specular transport builder missing');
    }
    const graph = builder.createTiledSpecularTransport(builder.generateSpecularContinuations(
      buildRayPassWGSL(ray, 'specular', params), { primaryWater: params?.primaryWater }));
    const split = window.EngineLightingStageBuilder.splitLightingStage(graph, 'specular');
    let selected = params?.primaryWater === false ? builder.compactOpaqueSpecularTransport(split) : split;
    if (params?.reliefDirectionalBounds === true) {
      if (params.worldGeometry !== true || params.globalRelief !== true) {
        throw new TypeError('Directional relief bounds require world relief geometry');
      }
      const directional = window.EngineReliefDirectionalBuilder;
      if (!directional?.applySpecularReliefDirectionalGraph) throw new Error('Shared relief bound builder missing');
      selected = directional.applySpecularReliefDirectionalGraph(selected, builder.functionRange);
    }
    if (params?.solarParentDirectionalBounds === true) {
      if (params.reliefDirectionalBounds !== true || params.primaryWater !== false || params.cloudTransport !== false) {
        throw new TypeError('Solar parent bounds require clear dry directional relief geometry');
      }
      const directional = window.EngineReliefDirectionalBuilder;
      if (!directional?.applySolarParentERPDirectionalGraph) throw new Error('Shared Solar parent bound builder missing');
      selected = directional.applySolarParentERPDirectionalGraph(selected, builder.functionRange);
    }
    return applySpecularLightingBuilderQa(finalizeStageGraph(selected, params), params);
  }

  function buildDirectTransportWGSL(ray, params) {
    const builder = window.EngineDirectTransportBuilder;
    if (!builder?.generateDirectContinuations || !builder?.createTiledDirectTransport) {
      throw new Error('Shared direct transport builder missing');
    }
    const graph = builder.createTiledDirectTransport(builder.generateDirectContinuations(
      buildRayPassWGSL(ray, 'direct', params), { primaryWater: params?.primaryWater }));
    const lighting = window.EngineLightingStageBuilder;
    const split = lighting.splitSolarVisibility(lighting.splitLightingStage(graph, 'direct'), 'direct');
    const transport = finalizeStageGraph(params?.primaryWater === false ? builder.compactOpaqueDirectTransport(split,
      { primarySkyDeferred: primarySkyDeferred(params) }) : split, params);
    return applyDirectLightingBuilderQa(transport, params);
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

  function createRuntimeRaySourceProvider(ray) {
    if (!ray || typeof ray.createRayStarsWGSL !== 'function' || typeof ray.createRaySkyWGSL !== 'function')
      throw TypeError('Runtime stellar source factories required');
    // Raw factories retain the captured illustrative revision for old evidence.
    // Every real host selects this shared current policy, never a UI feature flag.
    const stellarProvider = {...ray,stellarSourceRevision:'radiometric-v2',
      createRayStarsWGSL:options=>ray.createRayStarsWGSL({...options,stellarRadiometry:true}),
      createRaySkyWGSL:options=>ray.createRaySkyWGSL({...options,stellarRadiometry:true}),
      ...(typeof ray.createAtmosphereCooperativeCompositePassWGSL === 'function'
        ? {createAtmosphereCooperativeCompositePassWGSL:(source,capabilities)=>
          ray.createAtmosphereCooperativeCompositePassWGSL(source,{...capabilities,stellarRadiometry:true})} : {})};
    if (typeof window.EngineAtmosphereTransport?.createProvider !== 'function')
      throw Error('Runtime RGB atmosphere source policy missing');
    if (typeof window.EngineSunlessAtmosphere?.createProvider !== 'function')
      throw Error('Runtime atmosphere source demand policy missing');
    return window.EngineSunlessAtmosphere.createProvider(window.EngineAtmosphereTransport.createProvider(stellarProvider));
  }

  window.EngineRayPassManifest = {
    createRuntimeRaySourceProvider,
    PASSES,
    DIRECT_TRANSPORT_STAGES,
    GLASS_TRANSPORT_STAGES,
    getGlassTransportStages,
    SPECULAR_TRANSPORT_STAGES,
    getSpecularTransportStages,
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
    applyDirectLightingLineShadowLoop,
  };
})();
