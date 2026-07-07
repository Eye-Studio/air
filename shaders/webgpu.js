(function () {
  const { createPostWGSL } = window.EngineShaderChunks.webgpuPost;
  const { createBlitWGSL } = window.EngineShaderChunks.webgpuBlit;

  function createWGSL(maxSpheres) {
    const ray = window.EngineShaderChunks.webgpuRay;
    return [
      ray.createRayHeaderWGSL(maxSpheres),
      ray.createRayIntersectionsWGSL(),
      ray.createRayCharacterWGSL(),
      ray.createRayStarsWGSL(),
      ray.createRayAtmosphereWGSL(),
      ray.createRayCloudsWGSL(),
      ray.createRaySkyWGSL(),
      ray.createRayLineLightsWGSL(),
      ray.createRayBoxMaterialsWGSL(),
      ray.createRaySceneWGSL(),
      ray.createRayShadowSamplingWGSL(),
      ray.createRayShadowLocalWGSL(),
      ray.createRayLineLightShadingWGSL(),
      ray.createRayShadowDirectionalWGSL(),
      ray.createRayAmbientWGSL(),
      ray.createRayShadingWGSL(),
      ray.createRayLensWGSL(),
      ray.createRayRenderWGSL(),
      ray.createRayFragmentWGSL(),
    ].join('\n');
  }

  window.EngineShaders = window.EngineShaders || {};
  window.EngineShaders.webgpu = { createPostWGSL, createBlitWGSL, createWGSL };
})();
