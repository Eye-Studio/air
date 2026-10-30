/** Loopback QA host. Keeps one device/document across explicit scene restarts. */
export function installTransportComparison({ window, document, location, history, MutationObserver,
  transform, initialArm = 'reference', name = 'Transport candidate',
  factory = 'buildSpecularTransportWGSL', allowedFiles = ['specular-expand.wgsl'] }) {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
    || !/^\/ground\//.test(location.pathname)) throw Error('Local ground comparison route required');
  if (!['reference', 'candidate'].includes(initialArm) || typeof transform !== 'function'
    || !['buildSpecularTransportWGSL', 'buildGlassTransportWGSL', 'buildDirectTransportWGSL'].includes(factory)
    || !Array.isArray(allowedFiles) || !allowedFiles.length || new Set(allowedFiles).size !== allowedFiles.length)
    throw TypeError('Comparison contract');
  let arm = initialArm, assembled = 'none', graphs = 0, manifest, host, ui;
  function refresh() {
    if (!ui) return;
    ui.status.textContent = `${name}: selected=${arm}; last-assembled=${assembled}; graphs=${graphs}. Changes apply on next scene entry.`;
    const inMenu = document.body.classList.contains('menu-mode');
    for (const button of ui.buttons) button.disabled = !inMenu;
  }
  Object.defineProperty(window, 'EngineBrowserSceneHost', { configurable: true,
    get: () => host, set(value) {
      if (typeof value?.start !== 'function') throw Error('Scene host contract changed');
      host = Object.freeze({ ...value, start(...args) {
        const url = new URL(location.href); url.searchParams.set('qa', 'planet-shadows');
        history.replaceState(null, '', url.href); return value.start.apply(value, args);
      } });
    } });
  Object.defineProperty(window, 'EngineRayPassManifest', { configurable: true,
    get: () => manifest, set(value) {
      if (typeof value?.[factory] !== 'function') throw Error('Transport factory changed');
      manifest = Object.freeze({ ...value, [factory](ray, params) {
        const graph = value[factory].call(value, ray, params);
        let result = graph;
        if (arm === 'candidate') {
          result = transform(graph, window.EngineGlassTransportBuilder.functionRange);
          if (result.manifest !== graph.manifest
            || Object.keys(result.files).join() !== Object.keys(graph.files).join()) throw Error('Comparison ABI changed');
          for (const [file, source] of Object.entries(graph.files))
            if (!allowedFiles.includes(file) && result.files[file] !== source) throw Error(`Unexpected stage change: ${file}`);
          if (!allowedFiles.some(file => result.files[file] !== graph.files[file])) throw Error('Candidate did not change a stage');
        }
        assembled = arm; graphs++; refresh(); return result;
      } });
    } });
  document.addEventListener('DOMContentLoaded', () => {
    const panel = document.createElement('aside'); panel.id = 'transportComparison';
    panel.style.cssText = 'position:fixed;bottom:65px;right:12px;z-index:60;background:#111e;color:white;padding:8px;max-width:480px;font:11px monospace';
    const status = document.createElement('p'); status.id = 'transportComparisonArm'; panel.append(status);
    const buttons = ['reference', 'candidate'].map(next => {
      const button = document.createElement('button'); button.textContent = `Next scene: ${next}`;
      button.addEventListener('click', () => {
        if (!document.body.classList.contains('menu-mode')) return;
        arm = next; refresh();
      });
      panel.append(button); return button;
    });
    document.body.append(panel); ui = { status, buttons }; refresh();
    new MutationObserver(refresh).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  });
}
