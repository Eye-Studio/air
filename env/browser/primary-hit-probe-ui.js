(function () {
  function mount({ renderer, signal, rocketPrimaryHitProbe = false, getContext = () => ({}) }) {
    if (signal.aborted) return;
    const panel = document.createElement('section'); panel.id = 'primaryHitProbePanel';
    panel.style.cssText = 'position:fixed;right:12px;top:128px;z-index:45;width:min(420px,90vw);max-height:35vh;overflow:auto;padding:8px;background:#17232a;color:#eee;font:11px monospace';
    const button = document.createElement('button'); button.id = 'primaryHitProbeButton';
    button.textContent = rocketPrimaryHitProbe ? 'Capture Rocket stratified primary hits'
      : 'Capture primary hit coverage';
    const output = document.createElement('pre'); output.id = 'primaryHitProbeResult';
    output.style.cssText = 'white-space:pre-wrap;margin:6px 0 0';
    output.textContent = rocketPrimaryHitProbe
      ? '16x8 cell-center hit0/flags on one submitted mono Rocket frame; not Dawn replay or admission.'
      : 'One submitted mono frame; diagnostic only, not work admission.';
    panel.append(button, output); document.body.append(panel);
    signal.addEventListener('abort', () => panel.remove(), { once: true });
    button.addEventListener('click', async () => {
      if (signal.aborted || button.disabled) return;
      button.disabled = true; output.textContent = 'Reading GPU buffers asynchronously…';
      try {
        const context = getContext();
        const result = await renderer.getPrimaryHitSnapshot();
        if (!signal.aborted) {
          const report = { ...result, context, pipelineStatus: renderer.getReflectionCompilationStatus?.() };
          const encoded = JSON.stringify(report, null, 2);
          output.textContent = encoded.length > 65536
            ? encoded.slice(0, 65536) + '\n…truncated to 64 KiB'
            : encoded;
        }
      } catch (error) {
        if (!signal.aborted) output.textContent = 'Diagnostic failed: ' + String(error?.message || error);
      } finally { if (!signal.aborted) button.disabled = false; }
    }, { signal });
  }
  window.EnginePrimaryHitProbe = Object.freeze({ mount });
})();
