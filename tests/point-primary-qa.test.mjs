import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { attachPointPrimaryQA } from '../env/browser/point-primary-qa.mjs';

test('point controls are explicit/local and never probe the disabled renderer', () => {
  for (const location of [{ hostname: 'airengine.tech', search: '?pointPrimary=1&framePerf=1' },
    { hostname: 'localhost', search: '?framePerf=1' },
    { hostname: 'localhost', search: '?pointPrimary=1&pointPrimary=1&framePerf=1' }]) {
    const result = attachPointPrimaryQA({ location, rhi: { getPrimaryPointSeedStatus() { throw Error('must not probe'); } } });
    assert.equal(result, null);
  }
});
test('same-pipeline control reports real status, restores rejected mutations and cleans up', () => {
  const dom = new JSDOM('<body></body>'), controller = new AbortController();
  let enabled = true, changes = 0;
  const rhi = { getPrimaryPointSeedStatus: () => ({ enabled }), setPrimaryPointSeedEnabled(value) { enabled = value; } };
  const control = attachPointPrimaryQA({ location: { hostname: 'localhost', search: '?pointPrimary=1&framePerf=1' },
    document: dom.window.document, signal: controller.signal, rhi, onChange() { changes++; } });
  const input = dom.window.document.querySelector('input');
  assert.equal(input.checked, true);
  input.checked = false; input.dispatchEvent(new dom.window.Event('change'));
  assert.equal(enabled, false); assert.equal(changes, 1);
  rhi.setPrimaryPointSeedEnabled = () => { throw Error('idle renderer required'); };
  input.checked = true; input.dispatchEvent(new dom.window.Event('change'));
  assert.equal(input.checked, false); assert.equal(changes, 1);
  assert.match(dom.window.document.querySelector('pre').textContent, /idle renderer/);
  controller.abort(); assert.equal(dom.window.document.body.children.length, 0);
  control.dispose(); dom.window.close();
});
test('an active timing burst rejects point toggles before renderer mutation', () => {
  const dom = new JSDOM('<body></body>'), controller = new AbortController();
  let writes = 0;
  attachPointPrimaryQA({ location: { hostname: 'localhost', search: '?pointPrimary=1&framePerf=1' },
    document: dom.window.document, signal: controller.signal, isBusy: () => true,
    rhi: { getPrimaryPointSeedStatus: () => ({ enabled: true }), setPrimaryPointSeedEnabled() { writes++; } } });
  const input = dom.window.document.querySelector('input'); input.checked = false;
  input.dispatchEvent(new dom.window.Event('change'));
  assert.equal(writes, 0); assert.equal(input.checked, true);
  assert.match(dom.window.document.querySelector('pre').textContent, /timing burst/);
  controller.abort(); dom.window.close();
});
