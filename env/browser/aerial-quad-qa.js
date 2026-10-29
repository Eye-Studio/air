(function () {
  function create({ rhi, signal }) {
    if (!signal || signal.aborted) throw Error('Aerial QA requires a live scene');
    const panel = document.createElement('fieldset');
    panel.id = 'aerialQuadQA';
    panel.style.cssText = 'position:fixed;top:180px;left:230px;z-index:51;background:#142020ee;color:#fff;font:12px monospace';
    const legend = document.createElement('legend'); legend.textContent = 'Adaptive aerial QA (approximation)';
    const compile = document.createElement('button'); compile.textContent = 'Compile adaptive aerial';
    const label = document.createElement('label');
    const toggle = document.createElement('input'); toggle.type = 'checkbox'; toggle.disabled = true;
    label.append(toggle, 'Adaptive aerial enabled');
    const status = document.createElement('div'); status.id = 'aerialQuadQaState'; status.textContent = 'Baseline; candidate not compiled';
    panel.append(legend, compile, label, status); document.body.append(panel);
    let closed = false;
    const dispose = () => { if (closed) return; closed = true; panel.remove(); };
    signal.addEventListener('abort', dispose, { once: true });
    compile.addEventListener('click', async () => {
      compile.disabled = true; status.textContent = 'Compiling candidate; baseline remains active';
      try {
        await rhi.prepareAerialQuad();
        if (closed) return;
        toggle.disabled = false; status.textContent = 'Ready; baseline active';
      } catch (error) {
        if (closed) return;
        status.textContent = 'Candidate failed: ' + error.message; compile.disabled = false;
      }
    }, { signal });
    toggle.addEventListener('change', () => {
      try {
        rhi.setAerialQuadEnabled(toggle.checked);
        panel.dataset.mode = toggle.checked ? 'adaptive' : 'baseline';
        status.textContent = toggle.checked ? 'Adaptive active (clear air only)' : 'Baseline active';
      } catch (error) { toggle.checked = false; status.textContent = error.message; }
    }, { signal });
    return { dispose };
  }
  window.EngineAerialQuadQA = { create };
})();
