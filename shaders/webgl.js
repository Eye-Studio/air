(function () {
  function createWebGLShaders(maxSpheres, maxBoxes = 32, maxLineLights = 8) {
    const glsl = window.EngineShaderChunks.webgl;
    const vsSource = glsl.createVertexGLSL();
    const fsSource = [
      glsl.createDeclarationsGLSL(maxSpheres, maxBoxes, maxLineLights),
      glsl.createIntersectionsGLSL(),
      glsl.createHitGLSL(),
      glsl.createLineLightsGLSL(maxLineLights),
      glsl.createStarsGLSL(),
      glsl.createAtmosphereGLSL(),
      glsl.createCloudsGLSL(),
      glsl.createSkyGLSL(),
      glsl.createBoxMaterialsGLSL(),
      glsl.createSceneGLSL(),
      glsl.createShadowLocalGLSL(),
      glsl.createLineLightShadingGLSL(maxLineLights),
      glsl.createShadowDirectionalGLSL(),
      glsl.createShadingGLSL(),
      glsl.createReflectionsGLSL(),
      glsl.createPostFxGLSL(),
      glsl.createRenderGLSL(),
      glsl.createFragmentGLSL(),
    ].join('\n');

    return { vsSource, fsSource };
  }

  window.EngineShaders = window.EngineShaders || {};
  window.EngineShaders.webgl = { createWebGLShaders };
})();
