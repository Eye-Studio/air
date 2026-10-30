export function attachPrimaryGlassDemandQA({ rhi, signal, document: doc = document }) {
  if (signal.aborted) return;
  const label = doc.createElement('label'), input = doc.createElement('input');
  input.type = 'checkbox'; input.checked = true;
  label.style.cssText = 'position:fixed;top:130px;right:12px;background:#17222cee;color:white;padding:8px;z-index:51;font:12px monospace';
  label.append(input, ' Primary Glass same-frame tile admission');
  input.addEventListener('change', () => {
    try { rhi.setPrimaryGlassDemandEnabled(input.checked); }
    catch (error) { input.checked = !input.checked; console.error(error); }
  }, { signal });
  doc.body.append(label);
  signal.addEventListener('abort', () => label.remove(), { once: true });
}
