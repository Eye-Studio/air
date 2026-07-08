(function () {
  const { createPostWGSL } = window.EngineShaderChunks.webgpuPost;
  const { createBlitWGSL } = window.EngineShaderChunks.webgpuBlit;
  const { buildRayPassWGSL } = window.EngineRayPassManifest;

  function createWGSL(maxSpheres) {
    const ray = window.EngineShaderChunks.webgpuRay;
    return buildRayPassWGSL(ray, 'monolithic', { maxSpheres });
  }

  function createRayPassWGSL(passId, maxSpheres) {
    const ray = window.EngineShaderChunks.webgpuRay;
    return buildRayPassWGSL(ray, passId, { maxSpheres });
  }

  window.EngineShaders = window.EngineShaders || {};
  window.EngineShaders.webgpu = {
    createPostWGSL,
    createBlitWGSL,
    createWGSL,
    createRayPassWGSL,
    listRayPasses: () => window.EngineRayPassManifest.listRayPasses(),
  };
})();
