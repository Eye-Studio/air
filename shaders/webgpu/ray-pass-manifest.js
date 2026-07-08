/**
 * Canonical ray-tracing pass layout for web + native.
 *
 * Pro Render pipeline:
 *   trace → direct → [glass → specular → glossy → indirect → atmosphere] → output
 */
(function () {
  const SHARED = [
    { fn: 'createRayHeaderWGSL', args: ['maxSpheres'] },
    { fn: 'createRayIntersectionsWGSL' },
  ];

  const PRO_BUFFER_COMMON = [{ fn: 'createRayProGBufferCommonWGSL' }];

  const MONOLITHIC_BODY = [
    { fn: 'createRayCharacterWGSL' },
    { fn: 'createRayStarsWGSL' },
    { fn: 'createRayAtmosphereWGSL' },
    { fn: 'createRayCloudsWGSL' },
    { fn: 'createRaySkyWGSL' },
    { fn: 'createRayLineLightsWGSL' },
    { fn: 'createRayBoxMaterialsWGSL' },
    { fn: 'createRaySceneWGSL' },
    { fn: 'createRayShadowSamplingWGSL' },
    { fn: 'createRayShadowLocalWGSL' },
    { fn: 'createRayLineLightShadingWGSL' },
    { fn: 'createRayShadowDirectionalWGSL' },
    { fn: 'createRayAmbientWGSL' },
    { fn: 'createRayShadingWGSL' },
    { fn: 'createRayLensWGSL' },
    { fn: 'createRayRenderWGSL' },
    { fn: 'createRayFragmentWGSL' },
  ];

  const SHADOWS = [
    { fn: 'createRayShadowSamplingWGSL' },
    { fn: 'createRayShadowLocalWGSL' },
    { fn: 'createRayLineLightShadingWGSL' },
    { fn: 'createRayShadowDirectionalWGSL' },
  ];

  const SKY_STACK = [
    { fn: 'createRayAtmosphereWGSL' },
    { fn: 'createRayCloudsWGSL' },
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
        { fn: 'createRayShadingWGSL' },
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
        { fn: 'createRayHeaderWGSL', args: ['maxSpheres'] },
        { fn: 'createRayIntersectionsWGSL' },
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
        { fn: 'createRayShadingWGSL' },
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
        { fn: 'createRayShadingWGSL' },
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
        { fn: 'createRayShadingWGSL' },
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
        { fn: 'createRayShadingWGSL' },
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
        { fn: 'createRayEffectsAtmosEntryWGSL' },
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
        { fn: 'createRayFinishToneWGSL' },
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
        { fn: 'createRayFinishToneWGSL' },
        { fn: 'createRayFinishDofWGSL' },
      ],
    },
  };

  const PRO_RENDER_CORE_ORDER = ['trace', 'direct', 'resolve', 'output'];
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

  function buildRayPassWGSL(ray, passId, params) {
    const pass = PASSES[passId];
    if (!pass) {
      throw new Error(`Unknown ray pass: ${passId}`);
    }
    if (pass.status !== 'active') {
      throw new Error(`Ray pass "${passId}" is not active yet (${pass.status})`);
    }
    return pass.chunks.map((chunk) => invokeChunk(ray, chunk, params)).join('\n');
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

  window.EngineRayPassManifest = {
    PASSES,
    PRO_RENDER_PASS_ORDER,
    PRO_RENDER_CORE_ORDER,
    PRO_RENDER_REFLECTION_ORDER,
    PRO_RENDER_OPTIONAL_ORDER,
    SHARED,
    buildRayPassWGSL,
    listRayPasses,
  };
})();
