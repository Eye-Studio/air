/**
 * Canonical ray-tracing pass layout for web + native.
 *
 * monolithic — legacy single fsMain (Standard Render)
 * primary / shade / effects / finish — Pro Render multi-pass compute chain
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

  const PASSES = {
    monolithic: {
      status: 'active',
      stage: 'render',
      label: 'Standard Render',
      entryPoints: { vertex: 'vsMain', fragment: 'fsMain' },
      chunks: [...SHARED, ...MONOLITHIC_BODY],
    },
    primary: {
      status: 'active',
      stage: 'compute',
      label: 'Pro · Primary trace',
      entryPoints: { compute: 'primaryMain' },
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
    shade: {
      status: 'active',
      stage: 'compute',
      label: 'Pro · Direct shading',
      entryPoints: { compute: 'shadeMain' },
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
    effects: {
      status: 'active',
      stage: 'compute',
      label: 'Pro · Reflections (deferred)',
      entryPoints: { compute: 'effectsMain' },
      chunks: [
        ...SHARED,
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferEffectsWGSL' },
        { fn: 'createRayProGBufferLoadWGSL' },
        { fn: 'createRayCharacterWGSL' },
        { fn: 'createRaySceneWGSL' },
        ...SKY_STACK,
        { fn: 'createRayLineLightsWGSL' },
        { fn: 'createRayBoxMaterialsWGSL' },
        { fn: 'createRayAmbientWGSL' },
        { fn: 'createRayShadingWGSL' },
        ...SHADOWS,
        { fn: 'createRayProEffectsWGSL' },
        { fn: 'createRayEffectsEntryWGSL' },
      ],
    },
    effectsFast: {
      status: 'active',
      stage: 'compute',
      label: 'Pro · Effects (fast)',
      entryPoints: { compute: 'effectsFastMain' },
      chunks: [
        { fn: 'createRayHeaderWGSL', args: ['maxSpheres'] },
        { fn: 'createRayIntersectionsWGSL' },
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferEffectsWGSL' },
        { fn: 'createRayEffectsFastEntryWGSL' },
      ],
    },
    finishDof: {
      status: 'active',
      stage: 'compute',
      label: 'Pro · Finish DOF (deferred)',
      entryPoints: { compute: 'finishDofMain' },
      chunks: [
        ...SHARED,
        ...PRO_BUFFER_COMMON,
        { fn: 'createRayProGBufferFinishWGSL' },
        { fn: 'createRayProGBufferLoadWGSL' },
        { fn: 'createRayCharacterWGSL' },
        ...SKY_STACK,
        { fn: 'createRayLineLightsWGSL' },
        { fn: 'createRayBoxMaterialsWGSL' },
        { fn: 'createRaySceneWGSL' },
        ...SHADOWS,
        { fn: 'createRayAmbientWGSL' },
        { fn: 'createRayShadingWGSL' },
        { fn: 'createRayProEffectsWGSL' },
        { fn: 'createRayLensWGSL' },
        { fn: 'createRayFinishToneWGSL' },
        { fn: 'createRayProSampleWGSL' },
        { fn: 'createRayFinishEntryWGSL' },
      ],
    },
    finishFast: {
      status: 'active',
      stage: 'compute',
      label: 'Pro · Finish (fast)',
      entryPoints: { compute: 'finishFastMain' },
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
  };

  const PRO_RENDER_BOOT_ORDER = ['primary', 'shade', 'effectsFast', 'finishFast'];
  const PRO_RENDER_DEFERRED_PASSES = ['effects', 'finishDof'];
  const PRO_RENDER_PASS_ORDER = [...PRO_RENDER_BOOT_ORDER, ...PRO_RENDER_DEFERRED_PASSES];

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
    PRO_RENDER_BOOT_ORDER,
    PRO_RENDER_DEFERRED_PASSES,
    SHARED,
    buildRayPassWGSL,
    listRayPasses,
  };
})();
