export function attachPrimaryPointSeedQA({ rhi, signal, onChange = () => {},
  document: doc = document, now = () => performance.now() }) {
  if (signal.aborted) return () => {};
  const panel = doc.createElement('section'), label = doc.createElement('label');
  const toggle = doc.createElement('input'), report = doc.createElement('pre');
  panel.id = 'primaryPointSeedQA';
  panel.style.cssText = 'position:fixed;left:12px;bottom:90px;z-index:51;max-width:390px;max-height:300px;overflow:auto;padding:10px;background:#17222cee;color:#eee;font:12px monospace';
  toggle.type = 'checkbox'; toggle.id = 'primaryPointSeedEnabled';
  label.append(toggle, ' Primary point acceleration (experimental)');
  panel.append(label, report);
  const compare = doc.createElement('button');
  compare.type = 'button'; compare.textContent = 'Compare primary GBuffer (not FPS)';
  compare.disabled = typeof rhi.requestPrimaryPointComparison !== 'function';
  panel.append(compare);
  let comparing = false;
  let lastUpdate = -Infinity;
  const update = (force = false) => {
    if (signal.aborted) return;
    const time = now();
    if (!force && time - lastUpdate < 500) return;
    lastUpdate = time;
    const status = rhi.getPrimaryPointSeedStatus();
    toggle.checked = status.enabled;
    report.textContent = JSON.stringify({ ...status, comparison: rhi.getPrimaryPointComparisonStatus?.() ?? null }, null, 2);
  };
  compare.addEventListener('click', async () => {
    if (comparing) return;
    comparing = true; compare.disabled = true;
    try { await rhi.requestPrimaryPointComparison(); }
    catch (error) { console.error('Primary comparison failed', error); }
    finally {
      comparing = false;
      if (!signal.aborted) { compare.disabled = false; update(true); }
    }
  }, { signal });
  toggle.addEventListener('change', () => {
    try { rhi.setPrimaryPointSeedEnabled(toggle.checked); onChange(); }
    catch (error) { console.error('Primary point toggle failed', error); }
    update(true);
  }, { signal });
  signal.addEventListener('abort', () => panel.remove(), { once: true });
  doc.body.append(panel); update(true);
  return () => update(false);
}
