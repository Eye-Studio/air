import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { admitOrdinaryPublicBurst, validatePublicProfileInput, PUBLIC_PROFILE_REVISION } from '../tools/stage-public-earth-profile.mjs';

const original = "const burst=precision&&perf&&new URLSearchParams(location['search'])['get']('gpuBurst')==='1';async function boot(){if(precision&&(await warmup(),setup(),burst)){showControls();}}globalThis.answer=burst;";
const transformed = admitOrdinaryPublicBurst(original);
const run = (search, hostname = 'localhost', precision = false, perf = false) => {
  const context = { URLSearchParams, location: { search, hostname }, precision, perf };
  vm.runInNewContext(transformed.source, context); return context.answer;
};
test('public profile changes exactly one admission expression and rejects source drift', () => {
  assert.equal(transformed.source.replace(transformed.replacement, transformed.old).replace(transformed.bootReplacement, transformed.bootOld), original);
  assert.throws(() => admitOrdinaryPublicBurst(''), /Exactly one/);
  assert.throws(() => admitOrdinaryPublicBurst(original + original), /Exactly one/);
});
test('ordinary control setup does not invoke precision warmup or change precision state', async () => {
  for (const precision of [false, true]) {
    const events = [], context = { URLSearchParams, precision, perf: true,
      location: { hostname: 'localhost', search: '?framePerf=1&gpuBurst=1&gpuBurstStart=manual' },
      warmup: async () => events.push('warmup'), setup: () => events.push('precisionSetup'), showControls: () => events.push('controls') };
    vm.runInNewContext(transformed.source + ';globalThis.boot=boot;', context);
    await context.boot();
    assert.equal(context.precision, precision);
    assert.deepEqual(events, precision ? ['warmup', 'precisionSetup', 'controls'] : ['controls']);
  }
});
test('ordinary burst requires explicit unique manual flags and exact loopback host', () => {
  const search = '?framePerf=1&gpuBurst=1&gpuBurstStart=manual';
  for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.equal(run(search, host), true);
  for (const host of ['airengine.tech', '192.168.2.80', 'localhost.example']) assert.equal(run(search, host), false);
  for (const omitted of ['framePerf=1&', 'gpuBurst=1&', '&gpuBurstStart=manual']) {
    assert.equal(run(search.replace(omitted, '')), false);
  }
  for (const flag of ['framePerf=1', 'gpuBurst=1', 'gpuBurstStart=manual']) assert.equal(run(search + '&' + flag), false);
  assert.equal(run('?gpuBurst=1', 'localhost', true, true), true);
  assert.equal(run('?gpuBurst=1', 'localhost', false, true), false);
});
test('staging rejects absent app, fake inventory and multiple/effective nonroot bases', () => {
  const info = { revision: PUBLIC_PROFILE_REVISION, bundles: {
    app: 'app.8019e37a41.js', character: 'character.cff0dc78bd.js', css: 'styles.be87a848e6.css' } };
  validatePublicProfileInput(info, '<html><head><base href="/" /></head></html>');
  for (const edit of [r => { r.bundles = {}; }, r => { delete r.bundles.app; },
    r => { r.bundles.app = 'app.0000000000.js'; }, r => { r.revision = 'unknown'; }]) {
    const changed = structuredClone(info); edit(changed);
    assert.throws(() => validatePublicProfileInput(changed, '<base href="/" />'));
  }
  for (const html of ['', '<base href="/ground/">', '<base href="/ground/"><base href="/" />', '<base href="/"><base href="/">']) {
    assert.throws(() => validatePublicProfileInput(info, html), /one effective root/);
  }
});
