(function () {
  'use strict';
  let ready;
  const promise = new Promise(resolve => { ready = resolve; });
  function wait({ signal, timeoutMs = 30000 } = {}) {
    return new Promise((resolve, reject) => {
      const stop = () => finish(signal.reason || new Error('Scene module wait cancelled'));
      const timer = setTimeout(() => finish(new Error('Browser module loading deadline exceeded')), timeoutMs);
      function finish(error) {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        if (error) reject(error); else resolve();
      }
      signal?.addEventListener('abort', stop, { once: true });
      if (signal?.aborted) stop();
      promise.then(() => finish());
    });
  }
  window.EngineBrowserModules = Object.freeze({ wait, ready });
})();
