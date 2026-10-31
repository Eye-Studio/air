import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../tools/qa/relief-cohorts-observer.js', import.meta.url), 'utf8');
function setup() {
  let node, tick = 0;
  const timers = new Set(), listeners = {}, window = { addEventListener(name, callback) { listeners[name] = callback; } };
  const context = { window, performance: { now: () => ++tick },
    setInterval() { const id = ++tick; timers.add(id); return id; }, clearInterval(id) { timers.delete(id); },
    document: { getElementById: () => node, createElement: () => ({ style: {} }), body: { append(value) { node = value; } } } };
  vm.runInNewContext(source, context);
  return { window, timers, listeners, evidence: () => JSON.parse(node.textContent) };
}

test('observer preserves options/signal/extra arguments, frozen receivers and transaction results', async () => {
  const h = setup(), controller = new AbortController(), packet = new Float32Array(16), options = { signal: controller.signal };
  let commits = 0, frames = 0, disposed = 0;
  const tx = Object.freeze({ token: 42, isReady() { assert.equal(this, tx); return true; },
    commit(value) { assert.equal(this, tx); commits++; return value; },
    rollback() { assert.equal(this, tx); return false; }, dispose() { assert.equal(this, tx); return 9; } });
  const original = Object.freeze({ get marker() { assert.equal(this, original); return 7; },
    getReliefSourceStatus() { assert.equal(this, original); return { current: 'single-point-v3' }; },
    prepareGlobalRelief(p, o, extra) { assert.equal(this, original); assert.equal(p, packet); assert.equal(o, options); assert.equal(extra, 17); return Promise.resolve(tx); },
    beginFrame() { assert.equal(this, original); frames++; return 12; },
    dispose() { assert.equal(this, original); disposed++; return 23; } });
  h.window.createRHI = async () => original;
  const rhi = await h.window.createRHI(null, { reliefSourceCapability: 'single-point-v3' });
  assert.equal(rhi.marker, 7); const result = await rhi.prepareGlobalRelief(packet, options, 17);
  assert.equal(result.token, 42); assert.equal(result.isReady(), true); assert.equal(result.commit(51), 51);
  assert.equal(result.rollback(), false); assert.equal(result.dispose(), 9);
  assert.equal(rhi.beginFrame({}), 12); rhi.beginFrame({ skipSceneRender: true });
  assert.equal(await rhi.dispose(), 23); assert.equal(await rhi.dispose(), 23);
  assert.equal(commits, 1); assert.equal(frames, 2); assert.equal(disposed, 1); assert.equal(h.timers.size, 0);
  assert.equal(h.evidence().current, null); assert.equal(h.evidence().realFrames, 1); assert.equal(h.evidence().generatedFrames, 1);
});

test('observer does not swallow aborts and retains synchronous preparation', async () => {
  const h = setup(), controller = new AbortController(); controller.abort();
  const original = { prepareGlobalRelief(packet, options) { options.signal.throwIfAborted(); }, dispose() {} };
  h.window.createRHI = async () => original;
  const rhi = await h.window.createRHI();
  assert.throws(() => rhi.prepareGlobalRelief(new Float32Array(16), { signal: controller.signal }), { name: 'AbortError' });
  original.prepareGlobalRelief = () => Object.freeze({ commit: () => 5 });
  assert.equal(rhi.prepareGlobalRelief(new Float32Array(16)).commit(), 5);
  await rhi.dispose(); assert.equal(h.timers.size, 0);
});
