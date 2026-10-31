(function () {
  function create({ signal, name, prepare, setEnabled }) {
    if (!signal || signal.aborted) throw Error('Variant QA requires a live scene');
    const lifetime = new AbortController();
    const panel = document.createElement('fieldset');
    panel.id = 'renderVariantQA';
    panel.style.cssText = 'position:fixed;top:180px;left:230px;z-index:51;background:#142020ee;color:#fff;font:12px monospace';
    const legend = document.createElement('legend'); legend.textContent = name + ' QA (approximation)';
    const compile = document.createElement('button'); compile.textContent = 'Prepare ' + name;
    const label = document.createElement('label'), toggle = document.createElement('input');
    toggle.type = 'checkbox'; toggle.disabled = true; label.append(toggle, name + ' enabled');
    const status = document.createElement('div'); status.id = 'renderVariantQaState'; status.textContent = 'Baseline; candidate not compiled';
    panel.append(legend, compile, label, status); document.body.append(panel);
    let closed = false, pending = false, ready = false, enabled = false;
    const dispose = () => { if (closed) return; closed = true; lifetime.abort(); panel.remove(); };
    signal.addEventListener('abort', dispose, { once: true, signal: lifetime.signal });
    compile.addEventListener('click', async () => {
      if (pending || ready || closed) return;
      pending = true; compile.disabled = true; status.textContent = 'Preparing candidate; baseline remains active';
      try {
        await prepare(); if (closed) return;
        ready = true; toggle.disabled = false; status.textContent = 'Ready; baseline active';
      } catch (error) {
        if (closed) return;
        status.textContent = 'Candidate failed: ' + error.message; compile.disabled = false;
      } finally { pending = false; }
    }, { signal: lifetime.signal });
    toggle.addEventListener('change', () => {
      try {
        setEnabled(toggle.checked); enabled = toggle.checked;
        panel.dataset.mode = enabled ? 'candidate' : 'baseline';
        status.textContent = enabled ? name + ' enabled (eligible clear-air views only)' : 'Baseline active';
      } catch (error) { toggle.checked = enabled; status.textContent = error.message; }
    }, { signal: lifetime.signal });
    return { dispose };
  }
  window.EngineRenderVariantQA = { create };
})();
