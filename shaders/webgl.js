(function () {
  function createWebGLShaders(maxSpheres, maxBoxes = 32) {
    const glsl = window.EngineShaderChunks.webgl;
    const vsSource = glsl.createVertexGLSL();
    const fsSource = [
      glsl.createDeclarationsGLSL(maxSpheres, maxBoxes),
      glsl.createIntersectionsGLSL(),
      glsl.createHitGLSL(),
      glsl.createStarsGLSL(),
      glsl.createAtmosphereGLSL(),
      glsl.createCloudsGLSL(),
      glsl.createSkyGLSL(),
      glsl.createSceneGLSL(),
      glsl.createShadowLocalGLSL(),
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
