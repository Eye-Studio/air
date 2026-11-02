import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

function sceneFixture() {
  const gate = deferred(), started = deferred(), abort = new AbortController();
  const calls = { owners: 0, runners: 0, fieldDisposals: 0 };
  const bank = { pipelines: { directPrepare: {}, specularSolarLighting: {} },
    aerialFieldEnabled: true, getAerialFieldRuntime: () => ({}) };
  const tap = { lastWorldArgs: [null, bank, null, null, { aerialFieldView: {} }] };
  const dependencies = {
    buildDemandSkyField: args => ({ directPrepare: args.directPrepare, specularSolar: args.specularSolar }),
    async prepareDemandSkyRuntime({ pipelines }) {
      const originals = { direct: pipelines.directPrepare, specular: pipelines.specularSolarLighting };
      started.resolve(); await gate.promise;
      return { originals, directPrepare: {}, specularSolarLighting: {}, timings: {} };
    },
    createDemandSkyField() {
      calls.owners++;
      return { async dispose() { calls.fieldDisposals++; }, abortFrame() {} };
    },
  };
  let source = readFileSync(new URL('./helpers/demand-sky-scene.mjs', import.meta.url), 'utf8');
  // Execute the actual helper body, substituting only its module dependencies.
  source = source.replace(/^import[^\n]*\n/gm, '')
    .replace('export async function prepareDemandScene', 'async function prepareDemandScene')
    .replaceAll('import.meta.url', '__moduleUrl').replaceAll('import(', '__load(');
  const context = {
    URL, __moduleUrl: 'http://localhost/tests/helpers/demand-sky-scene.mjs',
    __load: async () => dependencies,
    window: { EngineWgslModuleSelector: { selectStageModuleSource: s => s, functionRange() {} },
      EngineWebGPUProPipelines: { getProResourceContracts: () => ({}) } },
    analyzeAtmosphereField() {},
    async createFrameSourceVariant() {
      calls.runners++;
      return { async dispose() {}, setMode: () => true, getStatus: () => ({}), afterSubmit: async () => {} };
    },
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.prepareScene = prepareDemandScene;', context);
  const state = { device: {}, tap, signal: abort.signal, sources: { get: () => ({ code: 'canonical' }) } };
  return { bank, tap, abort, calls, gate, started, prepare: () => context.prepareScene(state, () => {}) };
}

async function htmlFixture() {
  const events = [], preparation = deferred(), retirement = deferred(), cleanup = deferred();
  const html = readFileSync(new URL('./demand-sky-scene.html', import.meta.url), 'utf8');
  const start = html.indexOf('const replacements=');
  const end = html.indexOf('window.__mountDemandSkyPanel=');
  assert.ok(start >= 0 && end > start);
  const context = { window: {}, navigator: { gpu: {} }, captureComputeSources: () => ({}),
    document: { getElementById: () => null } };
  vm.createContext(context);
  // Run the real interception/disposal functions, without loading game scripts.
  vm.runInContext(html.slice(start, end) + '\nglobalThis.qaState = state;', context);
  let encoder = {};
  const owner = { dispose() { events.push('original-dispose'); encoder = null; return retirement.promise; } };
  context.window.EngineWebGPURHI = { async createWebGPURHI() { return owner; } };
  const wrapped = await context.window.EngineWebGPURHI.createWebGPURHI();
  const state = context.qaState;
  state.preparation = preparation.promise;
  state.abort = { abort() { events.push('abort'); } };
  state.runner = { dispose() {
    assert.equal(encoder, null, 'original disposal must synchronously discard the encoder first');
    events.push('cached-field-cleanup'); return cleanup.promise;
  } };
  const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  return { wrapped, state, events, preparation, retirement, cleanup, tick };
}

test('bank or direct/specular source drift during awaited compilation rejects before creating the field owner', async () => {
  for (const drift of ['bank', 'directPrepare', 'specularSolarLighting']) {
    const f = sceneFixture(), pending = f.prepare();
    await f.started.promise;
    if (drift === 'bank') f.tap.lastWorldArgs[1] = { ...f.bank };
    else f.bank.pipelines[drift] = {};
    f.gate.resolve();
    await assert.rejects(pending, /Source bank changed during demand sky preparation/);
    assert.equal(f.calls.owners, 0); assert.equal(f.calls.runners, 0);
  }
  const unchanged = sceneFixture(), pending = unchanged.prepare();
  await unchanged.started.promise; unchanged.gate.resolve();
  const runner = await pending;
  assert.equal(unchanged.calls.owners, 1); assert.equal(unchanged.calls.runners, 1);
  await runner.dispose(); assert.equal(unchanged.calls.fieldDisposals, 1);
});

test('abort while compilation is pending is checked again before field owner creation', async () => {
  const f = sceneFixture(), pending = f.prepare(); await f.started.promise;
  f.abort.abort(Error('cancelled during compilation'));
  assert.equal(f.calls.owners, 0); f.gate.resolve();
  await assert.rejects(pending, /cancelled during compilation/);
  assert.equal(f.calls.owners, 0); assert.equal(f.calls.runners, 0);
});

test('HTML disposal holds the original lease while preparation is pending, then discards before field cleanup', async () => {
  const f = await htmlFixture(), disposal = f.wrapped.dispose();
  assert.equal(f.state.live, false); assert.deepEqual(f.events, ['abort']);
  await f.tick(); assert.deepEqual(f.events, ['abort'], 'pending compile must retain the underlying owner');
  f.preparation.resolve(); await f.tick();
  assert.deepEqual(f.events, ['abort', 'original-dispose', 'cached-field-cleanup']);
  assert.equal(f.state.runner, null);
  let settled = false; disposal.then(() => { settled = true; });
  f.retirement.resolve(); await f.tick(); assert.equal(settled, false, 'cached-field cleanup is still pending');
  f.cleanup.resolve(); await disposal; assert.equal(settled, true);
});

test('rejected preparation still releases the original owner and awaits cached-field cleanup', async () => {
  const f = await htmlFixture(), disposal = f.wrapped.dispose();
  f.preparation.reject(Error('compile failed')); await f.tick();
  assert.deepEqual(f.events, ['abort', 'original-dispose', 'cached-field-cleanup']);
  f.cleanup.resolve(); f.retirement.resolve(); await disposal;
});
