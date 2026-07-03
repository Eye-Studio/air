(function () {
  function createVertexGLSL() {
    return `

  attribute vec2 aPosition;
  void main() {
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgl = Object.assign(window.EngineShaderChunks.webgl || {}, { createVertexGLSL });
})();
