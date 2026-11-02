import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createHash, webcrypto } from 'node:crypto';

const source = await readFile(new URL('../tools/qa/relief-cohorts-observer.js', import.meta.url), 'utf8');
function setup(crypto) {
  let node, tick = 0;
  const nodes = [], revoked = [];
  const body = { append(value) { value.parentNode = body; nodes.push(value); if (value.id === 'reliefCohortEvidence') node = value; } };
  const timers = new Set(), listeners = {}, window = { addEventListener(name, callback) { listeners[name] = callback; } };
  const context = { window, crypto, performance: { now: () => ++tick },
    setInterval() { const id = ++tick; timers.add(id); return id; }, clearInterval(id) { timers.delete(id); },
    Blob, URL: { createObjectURL: () => 'blob:' + nodes.length, revokeObjectURL: url => revoked.push(url) },
    document: { getElementById: id => nodes.find(n => n.id === id), createElement: () => ({ style: {},
      addEventListener(name, callback) { this[name] = callback; }, remove() { const i = nodes.indexOf(this); if (i >= 0) nodes.splice(i, 1); } }), body } };
  vm.runInNewContext(source, context);
  return { window, timers, listeners, nodes, revoked, evidence: () => JSON.parse(node.textContent) };
}

test('manual HDR download follows submitted rather than newly committed publication and retires URLs', async () => {
  const crypto = delayedCrypto(), h = setup(crypto); let reads = 0;
  h.window.createRHI = async () => ({ prepareGlobalRelief: () => ({ commit() {} }),
    beginFrame() {}, endFrame() {}, dispose() {},
    async getSceneHdrSnapshot() { reads++; return { serial: 9, view: { source: 'parent-fine-v1', uniforms: [1, 2] }, bytes: new Uint8Array([0, 1]) }; } });
  const rhi = await h.window.createRHI(), p = new Float32Array(16); p[0] = 1;
  rhi.prepareGlobalRelief(p).commit();
  finish(crypto.jobs[0]); await flush();
  rhi.beginFrame({}); rhi.endFrame();
  p[0] = 2; rhi.prepareGlobalRelief(p).commit();
  rhi.beginFrame({ skipSceneRender: true }); rhi.endFrame();
  const button = h.nodes.find(n => n.id === 'reliefHdrCapture');
  assert.equal(reads, 0); await button.click();
  assert.equal(reads, 1);
  const event = h.evidence().events.find(e => e.event === 'hdr-captured');
  const input = new Float32Array(16); input[0] = 1;
  const expected = createHash('sha256').update(input).digest('hex');
  assert.equal(event.packetHash.sha256, expected);
  assert.equal(h.nodes.filter(n => n.download).length, 2);
  finish(crypto.jobs[1]); await flush();
  await rhi.dispose(); assert.equal(h.revoked.length, 2);
  assert.equal(h.nodes.filter(n => n.download).length, 0);
});

test('point rebases cannot claim prepared-input HDR equality and direct uploads invalidate the next frame', async () => {
  const crypto = delayedCrypto(), h = setup(crypto); let reads = 0;
  h.window.createRHI = async () => ({ prepareGlobalRelief: () => ({ commit() {} }),
    uploadGlobalRelief() {}, beginFrame() {}, endFrame() {}, dispose() {},
    async getSceneHdrSnapshot() { reads++; return { bytes: new Uint8Array(8) }; } });
  const rhi = await h.window.createRHI(), p = new Float32Array(16); p[0] = 3;
  rhi.prepareGlobalRelief(p).commit(); finish(crypto.jobs[0]); await flush();
  rhi.beginFrame({}); rhi.endFrame();
  const button = h.nodes.find(n => n.id === 'reliefHdrCapture'); await button.click();
  assert.equal(reads, 0); assert.match(h.evidence().events.at(-1).error, /point rebasing/);
  rhi.uploadGlobalRelief(p); rhi.beginFrame({}); rhi.endFrame(); await button.click();
  assert.equal(reads, 0); assert.equal(h.evidence().publications[0].current, null);
  assert.match(h.evidence().events.at(-1).error, /hash is not ready/);
  await rhi.dispose();
});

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

const flush = () => new Promise(resolve => setImmediate(resolve));
function delayedCrypto() {
  const jobs = [];
  return { jobs, subtle: { digest(algorithm, bytes) {
    assert.equal(algorithm, 'SHA-256');
    return new Promise((resolve, reject) => jobs.push({ bytes, resolve, reject }));
  } } };
}
function finish(job) {
  const digest = createHash('sha256').update(job.bytes).digest();
  job.resolve(digest.buffer.slice(digest.byteOffset, digest.byteOffset + digest.byteLength));
  return digest.toString('hex');
}
async function owner(h, transactionFactory = () => ({ commit() { return 7; }, rollback() { return 8; } })) {
  h.window.createRHI = async () => ({ prepareGlobalRelief: transactionFactory, dispose() {} });
  return h.window.createRHI();
}

test('owned snapshot hashes before caller mutation and associates asynchronous hash with commit/rollback', async () => {
  const crypto = delayedCrypto(), h = setup(crypto), rhi = await owner(h);
  const p = new Float32Array(16); p.set([1, 1]);
  const a = rhi.prepareGlobalRelief(p);
  p[4] = 900; const b = rhi.prepareGlobalRelief(p); p.fill(-1);
  assert.equal(a.commit(), 7);
  assert.equal(b.commit(), 7);
  assert.equal(h.evidence().publications[0].current.packetHash.state, 'pending');
  assert.equal(b.rollback(), 8);
  assert.equal(h.evidence().publications[0].current.transaction, 1);
  const hashA = finish(crypto.jobs[0]), hashB = finish(crypto.jobs[1]); await flush();
  assert.notEqual(hashA, hashB);
  const evidence = h.evidence(), commits = evidence.events.filter(e => e.event === 'packet-commit');
  assert.deepEqual(commits.map(e => e.packetHash.sha256), [hashA, hashB]);
  assert.equal(evidence.publications[0].current.packetHash.sha256, hashA);
  const rollback = evidence.events.find(e => e.event === 'packet-rollback');
  assert.equal(rollback.restoredPacketHash.sha256, hashA);
  await rhi.dispose();
});

test('failed commit/rollback never publish a new association; disposed owner hash remains correctly attributed', async () => {
  const crypto = delayedCrypto(), h = setup(crypto);
  let failCommit = true, failRollback = true;
  const rhi = await owner(h, () => ({ commit() { if (failCommit) throw 0; }, rollback() { if (failRollback) throw 'rollback'; } }));
  const tx = rhi.prepareGlobalRelief(new Float32Array(16));
  assert.throws(() => tx.commit(), e => e === 0);
  assert.equal(h.evidence().publications[0].current, null);
  failCommit = false; tx.commit();
  assert.throws(() => tx.rollback(), e => e === 'rollback');
  assert.equal(h.evidence().publications[0].current.transaction, 1);
  await rhi.dispose();
  const rhi2 = await owner(h); const hash = finish(crypto.jobs[0]); await flush();
  assert.equal(h.evidence().publications[0].disposed, true);
  assert.equal(h.evidence().publications[0].current.packetHash.sha256, hash);
  assert.equal(h.evidence().publications[1].current, null);
  assert.equal(h.timers.size, 1); await rhi2.dispose();
});

test('crypto absence, inflight budget and rejection are explicit and never invent hashes', async () => {
  const absent = setup(), rhi0 = await owner(absent);
  rhi0.prepareGlobalRelief(new Float32Array(16)).commit();
  assert.deepEqual(absent.evidence().publications[0].current.packetHash,
    { state: 'unavailable', sha256: null, reason: 'crypto-unavailable' });
  await rhi0.dispose();
  const crypto = delayedCrypto(), h = setup(crypto), rhi = await owner(h);
  const p = new Float32Array(16);
  rhi.prepareGlobalRelief(p); rhi.prepareGlobalRelief(p); rhi.prepareGlobalRelief(p).commit();
  assert.equal(crypto.jobs.length, 2);
  assert.equal(h.evidence().publications[0].current.packetHash.reason, 'inflight-limit');
  crypto.jobs[0].reject(0); finish(crypto.jobs[1]); await flush();
  const failed = h.evidence().events.find(e => e.event === 'packet-prepare').packetHash;
  assert.equal(failed.state, 'failed'); assert.equal(failed.sha256, null); assert.equal(failed.error, '0');
  rhi.prepareGlobalRelief(p); assert.equal(crypto.jobs.length, 3);
  finish(crypto.jobs[2]); await flush(); await rhi.dispose();
});

test('snapshot budget/shared memory rejection does not change forwarding or allocate a digest', async () => {
  const crypto = delayedCrypto(), h = setup(crypto), seen = [];
  const rhi = await owner(h, p => { seen.push(p); return { commit() {} }; });
  const large = new Float32Array(64 * 1024 * 1024 / 4 + 1);
  const shared = new Float32Array(new SharedArrayBuffer(64));
  for (const p of [large, shared]) rhi.prepareGlobalRelief(p).commit();
  assert.deepEqual(seen, [large, shared]); assert.equal(crypto.jobs.length, 0);
  for (const e of h.evidence().events.filter(e => e.event === 'packet-prepare')) {
    assert.equal(e.packetHash.state, 'unavailable'); assert.equal(e.packetHash.sha256, null);
  }
  await rhi.dispose();
});

test('real SHA-256 hashes exact subview bytes including signed zero and NaN payload', async () => {
  let pending;
  const h = setup({ subtle: { digest(...args) { pending = webcrypto.subtle.digest(...args); return pending; } } }), rhi = await owner(h);
  const backing = new Uint32Array(18); backing.set([0x80000000, 0x7fc01234], 1);
  const packet = new Float32Array(backing.buffer, 4, 16);
  const expected = createHash('sha256').update(new Uint8Array(packet.buffer, 4, 64)).digest('hex');
  rhi.prepareGlobalRelief(packet).commit();
  await pending; await flush();
  assert.equal(h.evidence().publications[0].current.packetHash.sha256, expected);
  await rhi.dispose();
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
