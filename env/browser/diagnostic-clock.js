/** Local profiling policy only; never changes the ordinary world clock. */
(function () {
  function read({ hostname, search } = {}) {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return null;
    const params = new URLSearchParams(search);
    if (params.getAll('framePerf').length !== 1 || params.get('framePerf') !== '1'
      || params.getAll('worldTime').length !== 1) return null;
    const text = params.get('worldTime');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(text)) return null;
    const timestampMs = Date.parse(text);
    if (!Number.isFinite(timestampMs) || new Date(timestampMs).toISOString() !== text) return null;
    return Object.freeze({ timestampMs, utcISO: text, paused: true });
  }
  window.EngineDiagnosticClock = Object.freeze({ read });
})();
