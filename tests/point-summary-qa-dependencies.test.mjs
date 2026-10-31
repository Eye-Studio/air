import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

test('bundled QA dependencies capture the reviewed factory before ordinary app replacement', async () => {
  const result = await build({ entryPoints: [fileURLToPath(new URL('../tools/candidates/point-summary-qa.mjs', import.meta.url))],
    bundle: true, platform: 'browser', format: 'iife',
    globalName: 'PointSummaryDependencies', write: false, legalComments: 'none' });
  const context = vm.createContext({}); context.window = context;
  vm.runInContext(result.outputFiles[0].text, context);
  const api = context.PointSummaryDependencies, original = api.ownerFactory;
  assert.equal(original, context.EngineWebGPUSceneBuffers);
  for (const name of ['applySpecularPointSummaryGraph', 'installPointSummaryOwnerHost', 'appendPointTraceSummaries'])
    assert.equal(typeof api[name], 'function');
  api.installPointSummaryOwnerHost({ window: context, ownerFactory: original,
    appendPointTraceSummaries: api.appendPointTraceSummaries });
  context.EngineWebGPUSceneBuffers = { createWebGPUSceneBuffers() { assert.fail('ordinary owner must not be allocated'); } };
  assert.notEqual(context.EngineWebGPUSceneBuffers, original);
  assert.equal(api.ownerFactory, original);
});

test('actual HTML injection installs summary owner before the transport graph and keeps opt-out unchanged', () => {
  const html = readFileSync(new URL('./transport-comparison-runtime.html', import.meta.url), 'utf8');
  const source = html.slice(html.indexOf('function start(api)'), html.indexOf('\nconst response'));
  for (const enabled of [false, true]) {
    const calls = [], window = {}, api = { initialArm: 'candidate', allowedFiles: ['specular-expand.wgsl'],
      install(options) { calls.push('graph'); assert.equal(options.window, window); },
      ...(enabled ? { ownerFactory: {}, appendPointTraceSummaries() {}, installOwner(options) {
        calls.push('owner'); assert.equal(options.window, window);
        assert.equal(options.ownerFactory, api.ownerFactory);
      } } : {}) };
    vm.runInNewContext(source + '\nstart(api);', { config: {}, window, api, document: {}, location: {}, history: {}, MutationObserver() {} });
    assert.deepEqual(calls, enabled ? ['owner', 'graph'] : ['graph']);
  }
  assert.ok(html.indexOf('document.open()') > html.indexOf('const injected'));
});
