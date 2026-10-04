(function () {
  // Compatibility port for classic game scripts; the host module owns devices.
  function createAudioLayer() {
    let host = null;
    let disposed = false;
    function getHost() {
      if (disposed) return null;
      if (!host && window.EngineAudioHost) {
        host = window.EngineAudioHost.createGameAudioHost();
      }
      return host;
    }
    function warm() { return getHost()?.unlock() ?? Promise.resolve(false); }
    function dispose() {
      if (disposed) return;
      disposed = true;
      window.removeEventListener('pointerdown', warm);
      window.removeEventListener('keydown', warm);
      window.removeEventListener('pagehide', dispose);
      host?.dispose();
    }
    window.addEventListener('pointerdown', warm, { passive: true });
    window.addEventListener('keydown', warm);
    window.addEventListener('pagehide', dispose);
    return {
      update(state) { return getHost()?.update(state) ?? false; },
      playCollision(event) { return disposed ? false : host?.playCollision(event) ?? false; },
      warm,
      dispose,
    };
  }
  window.EngineAudio = { createAudioLayer };
})();
