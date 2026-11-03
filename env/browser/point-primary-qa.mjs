/** Explicit local control only; importing it does not allocate GPU resources. */
export function attachPointPrimaryQA({ location, document, signal, rhi, onChange = () => {}, isBusy = () => false } = {}) {
  const p = new URLSearchParams(location?.search ?? '');
  const exact = key => p.getAll(key).length === 1 && p.get(key) === '1';
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location?.hostname)
    || !exact('pointPrimary') || !exact('framePerf') || p.has('qa') || signal?.aborted
    || !rhi.getPrimaryPointSeedStatus?.()) return null;
  const panel = document.createElement('aside'), label = document.createElement('label');
  panel.id = 'pointPrimaryQA';
  panel.style.cssText = 'position:fixed;top:128px;right:450px;z-index:9950;max-width:280px;padding:8px;background:#142020ee;color:white;font:11px monospace';
  const input = document.createElement('input'), output = document.createElement('pre');
  input.type = 'checkbox'; input.checked = rhi.getPrimaryPointSeedStatus().enabled;
  output.id = 'pointPrimaryQA-status'; output.style.cssText = 'white-space:pre-wrap;margin:6px 0 0';
  label.append(input, 'Point depth seed'); panel.append(label, output); document.body.append(panel);
  const refresh = () => { output.textContent = JSON.stringify(rhi.getPrimaryPointSeedStatus(), null, 2); };
  const change = () => {
    try { if (isBusy()) throw Error('GPU timing burst is running'); rhi.setPrimaryPointSeedEnabled(input.checked); onChange(); refresh(); }
    catch (error) { input.checked = rhi.getPrimaryPointSeedStatus().enabled; output.textContent = String(error.message ?? error); }
  };
  input.addEventListener('change', change);
  const timer = setInterval(refresh, 500);
  let closed = false;
  const dispose = () => {
    if (closed) return; closed = true;
    clearInterval(timer); input.removeEventListener('change', change);
    signal?.removeEventListener('abort', dispose); panel.remove();
  };
  signal?.addEventListener('abort', dispose, { once: true }); refresh();
  return Object.freeze({ dispose });
}
