export function attachAerialComparisonQA({ location, signal, rhi, document: doc = document }) {
  const params = new URLSearchParams(location.search);
  if (signal.aborted || params.get('framePerf') !== '1' || params.get('aerialCompare') !== '1'
      || !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return null;
  const panel = doc.createElement('fieldset');
  panel.id = 'aerialComparisonQA';
  panel.style.cssText = 'position:fixed;right:12px;top:180px;z-index:8;min-width:0;width:min(420px,calc(100vw - 24px));box-sizing:border-box;max-height:350px;overflow:auto;background:#142020ee;color:#fff;font:12px monospace';
  const legend = doc.createElement('legend');
  legend.textContent = 'Same-frame HDR comparison (not FPS)';
  const prepare = doc.createElement('button'), capture = doc.createElement('button'), status = doc.createElement('pre');
  prepare.textContent = 'Prepare HDR comparison';
  capture.textContent = 'Compare next real view'; capture.disabled = true;
  status.id = 'aerialComparisonStatus'; status.textContent = 'Unprepared; presentation stays canonical';
  status.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0 0';
  panel.append(legend, prepare, capture, status); doc.body.append(panel);
  let closed = false, pending = false;
  const show = value => { if (!closed) status.textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2); };
  prepare.addEventListener('click', async () => {
    if (closed || pending) return;
    pending = true; prepare.disabled = true; show('Preparing two comparison pipelines; canonical rendering unchanged');
    try { await rhi.prepareAerialField(); if (!closed) capture.disabled = false; show('Ready; captures are excluded from performance measurements'); }
    catch (error) { show('PREPARATION FAILED: ' + error.message); if (!closed) prepare.disabled = false; }
    finally { pending = false; }
  }, { signal });
  capture.addEventListener('click', async () => {
    if (closed || pending) return;
    pending = true; capture.disabled = true; show('Waiting for next real view, then paired HDR readback');
    try { show(await rhi.requestAerialFieldComparison()); }
    catch (error) { show('CAPTURE FAILED: ' + error.message); }
    finally { pending = false; if (!closed) capture.disabled = false; }
  }, { signal });
  signal.addEventListener('abort', () => { closed = true; panel.remove(); }, { once: true });
  return { panel };
}
