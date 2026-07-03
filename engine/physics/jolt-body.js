(function () {
  /** Jolt body adapter (stub → full rigid-body world later). */
  function createJoltBodyAdapter(joltModule) {
    if (!joltModule) {
      return { ready: false, stepBody: null };
    }
    return {
      ready: false,
      stepBody: null,
      module: joltModule,
    };
  }

  window.EngineJoltBody = {
    createJoltBodyAdapter,
  };
})();
