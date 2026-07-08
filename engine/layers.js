(function () {
  /**
   * Stack architecture:
   *
   *  Environment (env/*)
   *    canvas, input, settings UI, presents FramePacket via RHI + audio device
   *
   *  Game Engine (engine/game/*)
   *    levels, entities, cameras, objectives; orchestrates tick; builds FramePacket
   *
   *  Physics Engine (engine/physics/*)
   *    JS / WASM / Jolt backends; returns bodies + contacts
   *
   *  Math (engine/world.js, engine/character/math.js)
   *    shared linear algebra — used by all layers, not owned by physics
   *
   *  Render Engine / RHI (rhi/*)
   *    WebGPU WGSL multi-pass Pro Render; native wgpu later
   *
   *  Audio Engine (engine/audio.js)
   *    spatial audio; consumes positions/events from FramePacket
   */
  window.EngineLayers = {
    ENVIRONMENT: 'environment',
    GAME: 'game',
    PHYSICS: 'physics',
    MATH: 'math',
    RENDER: 'render',
    AUDIO: 'audio',
    paths: {
      environment: 'env/browser/',
      game: 'engine/game/',
      physics: 'engine/physics/',
      render: 'rhi/',
      audio: 'engine/audio.js',
    },
  };
})();
