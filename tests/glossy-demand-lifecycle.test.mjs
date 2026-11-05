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

function host({ failOptionalOnce = false, failIndirectOnce = false, splitSpecular = false, signal } = {}) {
  const base = deferred(), specular = deferred(), glossy = deferred(), indirect = deferred(), calls = [], warnings = [];
  const ready = { glossy: false, indirect: false };
  let baseReady = false;
  let specularReady = !splitSpecular;
  const context = { signal, console: { error: (...args) => warnings.push(args) }, proPipelines: {
    pipelines: { atmosphere: {} },
    hasGlossyPass: () => ready.glossy,
    hasIndirectPass: () => ready.indirect,
    hasReflectionPasses: ({ skipGlossy, skipIndirect, skipSpecular = false }) => baseReady && (skipSpecular || specularReady)
      && (skipGlossy || ready.glossy) && (skipIndirect || ready.indirect),
    compileReflectionPasses: options => {
      assert.equal(options.skipIndirect, true, 'base compilation must exclude indirect stages');
      if (splitSpecular) {
        calls.push(['profile',options.skipSpecular]);
        return (options.skipSpecular?base:specular).promise.then(()=>{baseReady=true;if(!options.skipSpecular)specularReady=true;});
      }
      calls.push(['base', options.skipGlossy]);
      return base.promise.then(() => { baseReady = true; });
    },
    compilePass: name => {
      calls.push(['optional', name]);
      if ((name === 'glossy' && failOptionalOnce) || (name === 'indirect' && failIndirectOnce)) {
        if (name === 'glossy') failOptionalOnce = false;
        else failIndirectOnce = false;
        return Promise.reject(new Error('optional failed'));
      }
      return ({ glossy, indirect })[name].promise.then(() => { ready[name] = true; });
    },
  } };
  vm.runInNewContext(`let disposed = false, reflectionCompilePromise = null,
    glossyRequested = false, indirectRequested = false, specularRequested = true,
    primaryWater = false, reflectionCompileSkipSpecular = false, reflectionFailure = null;
    const optionalJobs = { glossy: { promise: null, failure: null }, indirect: { promise: null, failure: null } };
    const reportedReflectionFailures = new WeakSet();
    ${rhi.slice(start, end)}
    this.api = { ensure: ensureReflectionPasses, report: reportReflectionFailure,
      ${rhi.slice(statusStart, statusEnd)}
      close: () => { disposed = true; } };`, context);
  return { ...context.api, base, specular, glossy, indirect, calls, warnings };
}

test('ON requested during pending OFF waits for missing specular before admitting glossy',async()=>{
  const state=host({splitSpecular:true});
  const off=state.ensure({skipSpecular:true});
  const on=state.ensure({skipSpecular:false,skipGlossy:false});
  assert.deepEqual(state.calls,[['profile',true]]);
  state.base.resolve();await off;await tick();
  assert.deepEqual(state.calls,[['profile',true],['profile',false]]);
  let finished=false;on.then(()=>{finished=true;});await tick();assert.equal(finished,false);
  state.specular.resolve();await tick();
  assert.deepEqual(state.calls,[['profile',true],['profile',false],['optional','glossy']]);
  state.glossy.resolve();await on;assert.equal(finished,true);
});

test('closing during pending OFF rejects queued ON without new compiler work',async()=>{
  const state=host({splitSpecular:true});
  const off=state.ensure({skipSpecular:true});
  const on=state.ensure({skipSpecular:false});const rejected=assert.rejects(on,/disposed/);
  state.close();state.base.resolve();await off;await rejected;
  assert.deepEqual(state.calls,[['profile',true]]);
});

test('base reflection readiness does not await or start optional glossy stages', async () => {
  const state = host();
  const promise = state.ensure();
  assert.equal(state.ensure(), promise);
  assert.deepEqual(state.calls, [['base', true]]);
  state.base.resolve();
  await promise;
  await state.ensure();
  assert.deepEqual(state.calls, [['base', true]]);
  assert.equal(state.getReflectionCompilationStatus().indirect, 'idle');
});

for (const firstJob of ['glossy', 'indirect']) {
  test(`${firstJob} readiness is independent of the other pending optional job`, async () => {
    const state = host();
    const base = state.ensure();
    const demand = id => ({ skipGlossy: id !== 'glossy', skipIndirect: id !== 'indirect' });
    const otherJob = firstJob === 'glossy' ? 'indirect' : 'glossy';
    const first = state.ensure(demand(firstJob));
    const other = state.ensure(demand(otherJob));
    assert.equal(state.ensure(demand(firstJob)), first);
    assert.equal(state.ensure(demand(otherJob)), other);
    assert.equal(state.getReflectionCompilationStatus().base, 'compiling');
    assert.equal(state.getReflectionCompilationStatus().glossy, 'compiling');
    assert.equal(state.getReflectionCompilationStatus().indirect, 'compiling');
    assert.deepEqual(state.calls, [['base', true]]);
    state.base.resolve();
    await base;
    await tick();
    assert.deepEqual(state.calls, [['base', true], ['optional', firstJob], ['optional', otherJob]]);
    state[firstJob].resolve();
    await first;
    await state.ensure(demand(firstJob));
    await state.ensure();
    assert.equal(state.getReflectionCompilationStatus()[firstJob], 'ready');
    assert.equal(state.getReflectionCompilationStatus()[otherJob], 'compiling');
    assert.equal(state.calls.length, 3, 'ready/base consumers must not resubmit optional work');
    state[otherJob].resolve();
    await other;
    await state.ensure({ skipGlossy: false, skipIndirect: false });
    assert.equal(state.getReflectionCompilationStatus()[otherJob], 'ready');
    assert.equal(state.calls.length, 3);
  });

  test(`${firstJob} failure stays isolated and only its explicit retry clears the latch`, async () => {
    const state = host(firstJob === 'glossy' ? { failOptionalOnce: true } : { failIndirectOnce: true });
    const demand = id => ({ skipGlossy: id !== 'glossy', skipIndirect: id !== 'indirect' });
    const otherJob = firstJob === 'glossy' ? 'indirect' : 'glossy';
    const both = state.ensure({ skipGlossy: false, skipIndirect: false });
    const rejected = assert.rejects(both, /optional failed/);
    state.base.resolve();
    await rejected;
    assert.equal(state.getReflectionCompilationStatus().base, 'ready');
    assert.equal(state.getReflectionCompilationStatus()[firstJob], 'error');
    assert.equal(state.getReflectionCompilationStatus()[`${firstJob}Error`], 'optional failed');
    assert.equal(state.getReflectionCompilationStatus()[otherJob], 'compiling');
    assert.equal(state.getReflectionCompilationStatus()[`${otherJob}Error`], null);
    const other = state.ensure({ ...demand(otherJob), retryFailed: true });
    state[otherJob].resolve();
    await other;
    assert.equal(state.getReflectionCompilationStatus()[firstJob], 'error');
    await state.ensure();
    await assert.rejects(state.ensure(demand(firstJob)), /optional failed/);
    state.report(new Error('optional failed'));
    state.report(new Error('optional failed'));
    assert.equal(state.warnings.length, 1);
    assert.equal(state.calls.length, 3);
    const retry = state.ensure({ ...demand(firstJob), retryFailed: true });
    assert.equal(state.ensure({ ...demand(firstJob), retryFailed: true }), retry);
    await tick();
    assert.equal(state.calls.filter(([, id]) => id === firstJob).length, 2);
    assert.equal(state.calls.filter(([, id]) => id === otherJob).length, 1);
    state[firstJob].resolve();
    await retry;
    assert.equal(state.getReflectionCompilationStatus()[firstJob], 'ready');
    assert.equal(state.getReflectionCompilationStatus()[`${firstJob}Error`], null);
  });
}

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
  const full = state.ensure({ skipGlossy: false, skipIndirect: false });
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
  const full = state.ensure({ skipGlossy: false, skipIndirect: false });
  const rejected = assert.rejects(full, /disposed/);
  state.close();
  state.base.resolve();
  await rejected;
  assert.deepEqual(state.calls, [['base', true]]);
  await assert.rejects(state.ensure(), /disposed/);
});

test('base failure is preserved and cannot admit optional work', async () => {
  const state = host();
  const full = state.ensure({ skipGlossy: false, skipIndirect: false });
  const rejected = assert.rejects(full, /base failed/);
  state.base.reject(new Error('base failed'));
  await rejected;
  assert.deepEqual(state.calls, [['base', true]]);
});

test('requested mode matches f32 shader eligibility instead of f64 thresholds', () => {
  const expression = rhi.match(/glossyRequested = (window\.EngineReflectionDemand\.needsGlossy\(frame, \{ forceGlossy \}\));\r?\n\s*indirectRequested =/)[1];
  const window = {};
  new Function('window', readFileSync(new URL('../engine/render/reflection-demand.js', import.meta.url), 'utf8'))(window);
  const requestedWithPolicy = new Function('window', 'frame', 'forceGlossy', `return ${expression}`);
  const requested = (frame, forceGlossy) => requestedWithPolicy(window, frame, forceGlossy);
  for (const [enable, blur] of [[0, 2], [1, 0], [1, 1], [0.4999999999, 1], [NaN, 1], [1, NaN]]) {
    const expected = !(Math.fround(enable) < 0.5 || Math.fround(blur) < 0.5);
    assert.equal(requested({ enableReflections: enable, reflectionBlurMethod: blur }, false), expected);
    assert.equal(requested({ enableReflections: enable, reflectionBlurMethod: blur }, true), true);
  }
});
