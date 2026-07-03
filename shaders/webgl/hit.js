(function () {
  function createHitGLSL() {
    return `
  struct Hit {
    float t;
    vec3 normal;
    vec3 color;
    float reflectivity;
    float roughness;
    float emission;
    float isGravityBody;
  };
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createHitGLSL });
})();
