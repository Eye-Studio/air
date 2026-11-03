(function () {
  function mount({ renderer, signal, getContext = () => ({}) }) {
    if (signal.aborted) return;
    const panel = document.createElement('section'); panel.id = 'primaryHitProbePanel';
    panel.style.cssText = 'position:fixed;right:12px;top:128px;z-index:45;width:min(420px,90vw);max-height:35vh;overflow:auto;padding:8px;background:#17232a;color:#eee;font:11px monospace';
    const button = document.createElement('button'); button.id = 'primaryHitProbeButton';
    button.textContent = 'Capture primary hit coverage';
    const output = document.createElement('pre'); output.id = 'primaryHitProbeResult';
    output.style.cssText = 'white-space:pre-wrap;margin:6px 0 0';
    output.textContent = 'One submitted mono frame; diagnostic only, not work admission.';
    const sourceButton = document.createElement('button'); sourceButton.textContent = 'Capture exact primary source';
    const download = document.createElement('a'); download.hidden = true;
    let sourceUrl = null;
    panel.append(button, sourceButton, download, output); document.body.append(panel);
    signal.addEventListener('abort', () => {
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
      panel.remove();
    }, { once: true });
    sourceButton.addEventListener('click', async () => {
      if (signal.aborted || sourceButton.disabled) return;
      sourceButton.disabled = true; download.hidden = true;
      output.textContent = 'Waiting for the next submitted mono frame, then reading source buffers…';
      try {
        const result = await renderer.getPrimarySourceSnapshot();
        const blob = await window.EngineWebGPUPrimaryReadback.packSource(result);
        if (signal.aborted) return;
        if (sourceUrl) URL.revokeObjectURL(sourceUrl);
        sourceUrl = URL.createObjectURL(blob); download.href = sourceUrl;
        download.download = 'primary-source-' + result.serial + '.airprimary';
        download.textContent = 'Download exact primary source (' + blob.size + ' bytes)'; download.hidden = false;
        const { resources, ...metadata } = result;
        output.textContent = JSON.stringify({ ...metadata,
          resourceBytes: Object.fromEntries(Object.entries(resources).map(([name, bytes]) => [name, bytes.byteLength])) }, null, 2);
      } catch (error) {
        if (!signal.aborted) output.textContent = 'Source diagnostic failed: ' + String(error?.message || error);
      } finally { if (!signal.aborted) sourceButton.disabled = false; }
    }, { signal });
    button.addEventListener('click', async () => {
      if (signal.aborted || button.disabled) return;
      button.disabled = true; output.textContent = 'Reading GPU buffers asynchronously…';
      try {
        const context = getContext();
        const result = await renderer.getPrimaryHitSnapshot();
        if (!signal.aborted) output.textContent = JSON.stringify({ ...result, context,
          pipelineStatus: renderer.getReflectionCompilationStatus?.() }, null, 2);
      } catch (error) {
        if (!signal.aborted) output.textContent = 'Diagnostic failed: ' + String(error?.message || error);
      } finally { if (!signal.aborted) button.disabled = false; }
    }, { signal });
  }
  window.EnginePrimaryHitProbe = Object.freeze({ mount });
})();
