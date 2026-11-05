// Tool-only DOM receipt export. Does not acquire a GPU or call game internals.
export function attachProfileDownload({ document, URL, Blob, MutationObserver }) {
  let reportText = null, objectURL = null, link = null;
  const clear = () => { link?.remove(); link = null; if (objectURL) URL.revokeObjectURL(objectURL); objectURL = null; };
  const observer = new MutationObserver(() => {
    const text = document.getElementById('gpuBurstReport')?.textContent;
    if (!text) { if (reportText !== null) { reportText = null; clear(); } return; }
    if (text === reportText) return;
    let report;
    try { report = JSON.parse(text); } catch { return; }
    reportText = text; clear();
    const settings = Array.from(document.querySelectorAll('input[id], select[id]'), el => ({
      id: el.id, value: el.value, ...(el.type === 'checkbox' ? { checked: el.checked } : {}) }));
    const canvas = document.getElementById('glcanvas');
    const receipt = { report, settings, url: document.location.href,
      canvas: canvas ? { width: canvas.width, height: canvas.height } : null,
      terrainStatus: document.getElementById('terrainDebugHud')?.textContent ?? null,
      scope: 'Bounded submitted GPU frames on published code with local data; not foreground FPS or optimization acceptance' };
    objectURL = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }));
    link = document.createElement('a'); link.id = 'publicProfileDownload'; link.href = objectURL;
    link.download = 'public-earth-profile.json'; link.textContent = 'Download ordinary Earth GPU report';
    link.style.cssText = 'position:fixed;top:305px;right:12px;z-index:9999;background:#111;color:#fff;padding:8px';
    document.body.append(link);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  return () => { observer.disconnect(); clear(); };
}
if (typeof window !== 'undefined') {
  const stop = attachProfileDownload(window);
  window.addEventListener('pagehide', stop, { once: true });
}
