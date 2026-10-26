import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function fixture() {
  const context = vm.createContext({ window: {}, setTimeout, clearTimeout });
  vm.runInContext(readFileSync(new URL('../env/browser/module-ready.js', import.meta.url), 'utf8'), context);
  return context.window.EngineBrowserModules;
}
test('classic boot waits for modules and later waits reuse readiness', async () => {
  const api = fixture();
  let completed = false;
  const work = api.wait().then(() => { completed = true; });
  await Promise.resolve(); assert.equal(completed, false);
  api.ready(); await work;
  await api.wait({ timeoutMs: 1 });
});
test('module failure has a bounded deadline and scene abort cancels its wait', async () => {
  const api = fixture();
  await assert.rejects(api.wait({ timeoutMs: 1 }), /deadline exceeded/);
  const controller = new AbortController();
  const work = api.wait({ signal: controller.signal });
  controller.abort(Error('closed scene'));
  await assert.rejects(work, /closed scene/);
  await assert.rejects(api.wait({ signal: controller.signal }), /closed scene/);
  api.ready();
});
