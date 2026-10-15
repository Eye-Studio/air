import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setImmediate as tick } from 'node:timers/promises';

const rhi = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const start = rhi.indexOf('    function ensureReflectionPasses(');
const end = rhi.indexOf('    function needsOutputDof(', start);
const statusStart = rhi.indexOf('      getReflectionCompilationStatus()');
const statusEnd = rhi.indexOf('      ensureOutputDofPipeline,', statusStart);
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};

function host({ failOptionalOnce = false, signal } = {}) {
  const base = deferred(), glossy = deferred(), calls = [], warnings = [];
  let baseReady = false, glossyReady = false;
  const context = { signal, console: { error: (...args) => warnings.push(args) }, proPipelines: {
    hasGlossyPass: () => glossyReady,
    hasReflectionPasses: ({ skipGlossy }) => baseReady && (skipGlossy || glossyReady),
    compileReflectionPasses: options => {
      calls.push(['base', options.skipGlossy]);
      return base.promise.then(() => { baseReady = true; });
    },
    compilePass: name => {
      calls.push(['optional', name]);
      if (failOptionalOnce) {
        failOptionalOnce = false;
        return Promise.reject(new Error('optional failed'));
      }
      return glossy.promise.then(() => { glossyReady = true; });
    },
  } };
  vm.runInNewContext(`let disposed = false, reflectionCompilePromise = null,
    glossyCompilePromise = null, glossyRequested = false, reflectionFailure = null,
    glossyFailure = null, reportedReflectionFailure = null;
    ${rhi.slice(start, end)}
    this.api = { ensure: ensureReflectionPasses, report: reportReflectionFailure,
      ${rhi.slice(statusStart, statusEnd)}
      close: () => { disposed = true; } };`, context);
  return { ...context.api, base, glossy, calls, warnings };
}

test('base reflection readiness does not await or start optional glossy stages', async () => {
  const state = host();
  const promise = state.ensure();
  assert.equal(state.ensure(), promise);
  assert.deepEqual(state.calls, [['base', true]]);
  state.base.resolve();
  await promise;
  await state.ensure();
  assert.deepEqual(state.calls, [['base', true]]);
});

test('optional failure is sticky until an explicit retry, without automatic pipeline submissions', async () => {
  const state = host({ failOptionalOnce: true });
  const base = state.ensure();
  state.base.resolve();
  await base;
  await assert.rejects(state.ensure({ skipGlossy: false }), /optional failed/);
  await assert.rejects(state.ensure({ skipGlossy: false }), /optional failed/);
  assert.equal(state.getReflectionCompilationStatus().base, 'ready');
  assert.equal(state.getReflectionCompilationStatus().glossy, 'error');
  assert.equal(state.getReflectionCompilationStatus().glossyError, 'optional failed');
  state.report(new Error('optional failed'));
  state.report(new Error('optional failed'));
  assert.equal(state.warnings.length, 1);
  assert.equal(state.calls.filter(([name]) => name === 'optional').length, 1);
  await state.ensure({ skipGlossy: true });
  const retried = state.ensure({ skipGlossy: false, retryFailed: true });
  assert.equal(state.ensure({ skipGlossy: false, retryFailed: true }), retried,
    'concurrent explicit retries share one admitted attempt');
  await tick();
  assert.equal(state.calls.filter(([name]) => name === 'optional').length, 2);
  state.glossy.resolve();
  await retried;
  assert.equal(state.getReflectionCompilationStatus().glossy, 'ready');
  assert.equal(state.getReflectionCompilationStatus().glossyError, null);
  assert.equal(Object.isFrozen(state.getReflectionCompilationStatus()), true);
});

test('signal abort before base completion prevents optional admission', async () => {
  const controller = new AbortController();
  const state = host({ signal: controller.signal });
  const full = state.ensure({ skipGlossy: false });
  const rejected = assert.rejects(full, { name: 'AbortError' });
  controller.abort();
  state.base.resolve();
  await rejected;
  assert.deepEqual(state.calls, [['base', true]]);
});

test('falsey compiler rejection is still sticky rather than mistaken for idle', async () => {
  const state = host();
  const failed = state.ensure().then(() => assert.fail('lost null rejection'), error => assert.equal(error, null));
  state.base.reject(null);
  await failed;
  await state.ensure().then(() => assert.fail('retried falsey failure'), error => assert.equal(error, null));
  assert.deepEqual(state.calls, [['base', true]]);
});

test('full-chain QA override is loopback-only and cannot remove an enabled effect', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const prefix = app.slice(app.indexOf('const precisionQAView ='), app.indexOf('const precisionQAFrameTimes ='));
  const expression = app.match(/initialGlossy: ([^\n]+),/)[1];
  for (const [hostname, search, forced] of [
    ['localhost', '?qa=lab-front&glossyPass=full', true],
    ['airengine.tech', '?qa=lab-front&glossyPass=full', false],
    ['localhost', '?glossyPass=full', false],
    ['localhost', '?qa=lab-front&glossyPass=off', false],
  ]) {
    const ctx = { URLSearchParams, location: { hostname, search } };
    vm.runInNewContext(prefix + '\nthis.forced = forceGlossyPass;', ctx);
    assert.equal(ctx.forced, forced);
    const initial = new Function('forceGlossyPass', 'enableReflections', 'reflectionBlurMethod', `return ${expression}`);
    assert.equal(initial(ctx.forced, true, 0), forced);
    assert.equal(initial(ctx.forced, true, 2), true);
  }
});

test('full demand during base compilation queues once and does not hold base-only consumers', async () => {
  const state = host();
  const baseOnly = state.ensure();
  const full = state.ensure({ skipGlossy: false });
  assert.equal(state.ensure({ skipGlossy: false }), full);
  assert.deepEqual(state.calls, [['base', true]]);
  state.base.resolve();
  await baseOnly;
  await tick();
  assert.deepEqual(state.calls, [['base', true], ['optional', 'glossy']]);
  await state.ensure({ skipGlossy: true });
  let finished = false;
  full.then(() => { finished = true; });
  await tick();
  assert.equal(finished, false);
  state.glossy.resolve();
  await full;
  await state.ensure({ skipGlossy: false });
  assert.equal(state.calls.length, 2);
});

test('dispose before base completion blocks optional pipeline admission', async () => {
  const state = host();
  const full = state.ensure({ skipGlossy: false });
  const rejected = assert.rejects(full, /disposed/);
  state.close();
  state.base.resolve();
  await rejected;
  assert.deepEqual(state.calls, [['base', true]]);
  await assert.rejects(state.ensure(), /disposed/);
});

test('base failure is preserved and cannot admit optional work', async () => {
  const state = host();
  const full = state.ensure({ skipGlossy: false });
  const rejected = assert.rejects(full, /base failed/);
  state.base.reject(new Error('base failed'));
  await rejected;
  assert.deepEqual(state.calls, [['base', true]]);
});

test('requested mode matches f32 shader eligibility instead of f64 thresholds', () => {
  const expression = rhi.match(/glossyRequested = (forceGlossy \|\| [\s\S]*?);\r?\n\s*const viewSlot/)[1];
  const requested = new Function('frame', 'forceGlossy', `return ${expression}`);
  for (const [enable, blur] of [[0, 2], [1, 0], [1, 1], [0.4999999999, 1], [NaN, 1], [1, NaN]]) {
    const expected = !(Math.fround(enable) < 0.5 || Math.fround(blur) < 0.5);
    assert.equal(requested({ enableReflections: enable, reflectionBlurMethod: blur }, false), expected);
    assert.equal(requested({ enableReflections: enable, reflectionBlurMethod: blur }, true), true);
  }
});
