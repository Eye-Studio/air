import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function fixture() {
  const context = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pipeline-cache.js', import.meta.url), 'utf8'), context);
  const cache = context.window.EngineWebGPUPipelineCache.create({ capacity: 1 });
  const waiters = [];
  let modules = 0;
  const device = {
    createBindGroupLayout: descriptor => ({ descriptor }),
    createPipelineLayout: descriptor => descriptor,
    createShaderModule() { modules++; return { getCompilationInfo: async () => ({ messages: [] }) }; },
    createComputePipelineAsync: descriptor => new Promise(resolve => waiters.push(() => resolve({ descriptor }))),
  };
  const request = (code, assertOpen) => cache.getCompute(device, {
    code, entryPoint: 'main', bindGroups: [{ entries: [] }], assertOpen,
  });
  return { cache, device, waiters, request, modules: () => modules };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('overflow coalesces with live guards without promoting into retained LRU', async () => {
  const f = fixture(), first = f.request('a');
  const overflow = f.request('b', () => { throw Error('closed'); });
  assert.equal(overflow, f.request('b'));
  while (f.waiters.length < 2) await tick();
  assert.equal(f.modules(), 2); assert.equal(f.cache.snapshot(f.device).entries, 1);
  f.waiters[1](); await overflow;
  const retry = f.request('b'); assert.notEqual(retry, overflow);
  while (f.waiters.length < 3) await tick();
  f.waiters[2](); await retry; f.waiters[0](); await first;
  assert.equal(f.cache.snapshot(f.device).layouts, 1);
});

test('all-closed overflow rejects shared work and releases it for retry', async () => {
  const f = fixture(), first = f.request('a');
  const guard = () => { throw Error('closed'); };
  const overflow = f.request('b', guard);
  assert.equal(overflow, f.request('b', guard));
  await assert.rejects(overflow, /closed/);
  while (f.waiters.length < 1) await tick();
  assert.equal(f.modules(), 1);
  const retry = f.request('b'); assert.notEqual(retry, overflow);
  while (f.waiters.length < 2) await tick();
  f.waiters[1](); await retry; f.waiters[0](); await first;
});

test('retirement invalidates pending overflow and cached results together', async () => {
  const f = fixture(), first = f.request('a'), overflow = f.request('b');
  assert.equal(overflow, f.request('b'));
  while (f.waiters.length < 2) await tick();
  f.cache.retire(f.device);
  const rejected = [assert.rejects(first, /retired/), assert.rejects(overflow, /retired/)];
  f.waiters.forEach(resolve => resolve()); await Promise.all(rejected);
  assert.equal(f.cache.snapshot(f.device).entries, 0);
  assert.equal(f.cache.snapshot(f.device).layouts, 0);
});
