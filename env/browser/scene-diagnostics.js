(function () {
  'use strict';
  const MAX_BYTES = 256 * 1024;
  const bindings = new WeakMap();
  const copy = {
    en: {
      button: 'Download scene diagnostics',
      privacy: 'Local JSON only, on click. Includes scene/settings and bundle paths, not the page URL or query. Review before sharing.',
      ready: 'CPU staging only, not GPU readback or completion. UI may differ; profiling may be off.',
      saved: 'Download requested. CPU staging only; not GPU readback or completion. Profiling may be off.',
      error: 'Diagnostics could not be exported (invalid data, unavailable download, or over 256 KiB).',
    },
    ru: {
      button: 'Скачать диагностику сцены',
      privacy: 'Локальный JSON только по нажатию: сцена, настройки и пути сборки, без URL страницы и параметров запроса. Проверьте перед отправкой.',
      ready: 'Только данные CPU, не чтение GPU и не подтверждение завершения. Настройки могут отличаться; профилирование может быть выключено.',
      saved: 'Загрузка запрошена. Только данные CPU, не чтение GPU и не подтверждение завершения. Профилирование может быть выключено.',
      error: 'Не удалось экспортировать диагностику: неверные данные, загрузка недоступна или размер больше 256 КиБ.',
    },
  };
  function language() {
    return window.EngineSettingsLocale?.getLanguage?.() === 'en' ? 'en' : 'ru';
  }
  function localize() {
    const text = copy[language()];
    const button = document.getElementById('downloadSceneDiagnostics');
    const hint = document.getElementById('sceneDiagnosticsPrivacy');
    if (button) button.textContent = text.button;
    if (hint) hint.textContent = text.privacy;
  }
  localize();
  document.getElementById('controls')?.addEventListener('air:settings-language', localize);

  function encodedView(value) {
    if (value == null) return null;
    if (value.format !== 'cpu-f32-u32/v1' || !Number.isInteger(value.wordCount)
        || value.wordCount < 0 || value.wordCount > MAX_BYTES / 4
        || !(Array.isArray(value.words) || value.words instanceof Uint32Array)
        || value.words.length !== value.wordCount) throw new Error('Invalid encoded view');
    const words = Array.from(value.words);
    if (!words.every(word => Number.isInteger(word) && word >= 0 && word <= 0xffffffff)) {
      throw new Error('Invalid u32 word');
    }
    return { format: value.format, scope: 'last view CPU staging, not GPU completion', wordCount: value.wordCount, words };
  }

  function worldClock(value) {
    if (value == null) return null;
    if (!['fixed-qa', 'precision-qa', 'advancing'].includes(value.mode)
      || typeof value.utcISO !== 'string' || !Number.isFinite(Date.parse(value.utcISO))
      || new Date(value.utcISO).toISOString() !== value.utcISO
      || !Number.isFinite(value.rate) || value.rate < 0
      || value.mode === 'fixed-qa' && value.rate !== 0) throw Error('Invalid world clock');
    return { mode: value.mode, utcISO: value.utcISO, rate: value.rate };
  }

  function bind({ button, status, signal, capture }) {
    if (!button || typeof capture !== 'function') return () => {};
    bindings.get(button)?.();
    let disposed = false, busy = false, url = null, timer = null, anchor = null;
    let state = 'ready';
    const panel = button.closest('#controls');
    function show() { if (status) status.textContent = copy[language()][state]; }
    function release() {
      if (timer !== null) { window.clearTimeout(timer); timer = null; }
      anchor?.remove(); anchor = null;
      if (url !== null) {
        const previous = url; url = null;
        try { window.URL.revokeObjectURL(previous); } catch {}
      }
    }
    function dispose() {
      if (disposed) return;
      disposed = true;
      button.removeEventListener('click', download);
      panel?.removeEventListener('air:settings-language', show);
      signal?.removeEventListener('abort', dispose);
      release();
      if (bindings.get(button) === dispose) { bindings.delete(button); button.disabled = true; }
    }
    function download() {
      if (disposed || busy || signal?.aborted) return;
      busy = true;
      try {
        release();
        const snapshot = capture();
        if (disposed || signal?.aborted) return;
        const report = {
          format: 'air-scene-diagnostics', version: 1, timestamp: new Date().toISOString(),
          notes: [
            'encodedView is CPU staging data, NOT GPU readback or proof of GPU completion.',
            'uiControls may differ from encodedView; profiling may be off. Existing framePerformance only; no profiling session is started.',
          ],
          scene: snapshot.scene ?? null,
          rendererPending: snapshot.rendererPending === true,
          visibility: snapshot.visibility ?? null,
          focused: typeof snapshot.focused === 'boolean' ? snapshot.focused : null,
          encodedView: encodedView(snapshot.encodedView),
          renderer: snapshot.renderer ?? null,
          uiControls: snapshot.uiControls ?? null,
          worldClock: worldClock(snapshot.worldClock),
          framePerformance: snapshot.framePerformance ?? null,
          assets: (snapshot.assets ?? []).map(path => new URL(path, 'https://diagnostics.invalid/').pathname),
        };
        const json = JSON.stringify(report, null, 2);
        if (json.length > MAX_BYTES) throw new Error('Report too large');
        const blob = new window.Blob([json], { type: 'application/json' });
        if (blob.size > MAX_BYTES) throw new Error('Report too large');
        if (disposed || signal?.aborted) return;
        url = window.URL.createObjectURL(blob);
        anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'air-scene-diagnostics-' + report.timestamp.replace(/[:.]/g, '-') + '.json';
        anchor.hidden = true;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove(); anchor = null;
        // Give the browser time to consume the download before retiring its Blob URL.
        if (!disposed) timer = window.setTimeout(release, 30000);
        state = 'saved';
      } catch {
        release();
        state = 'error';
      } finally {
        busy = false;
        if (!disposed) show();
      }
    }
    bindings.set(button, dispose);
    if (signal?.aborted) { dispose(); return dispose; }
    button.disabled = false;
    show();
    button.addEventListener('click', download);
    panel?.addEventListener('air:settings-language', show);
    signal?.addEventListener('abort', dispose, { once: true });
    return dispose;
  }
  window.EngineSceneDiagnostics = Object.freeze({ bind });
})();
