import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
function method(signature) {
  const begin = source.indexOf(signature), open = begin + signature.length - 1;
  assert.ok(begin >= 0 && source[open] === '{');
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0); return source.slice(begin, end);
}
function deferred() {
  let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
function setup() {
  const retirements = [], calls = []; let lock = null;
  const lowPlanet = { buffer: {}, commit() { calls.push('planet-commit'); }, rollback() { calls.push('planet-rollback'); },
    dispose() { calls.push('planet-retire'); const d = deferred(); retirements.push(d);
      return d.promise.then(() => { lock = null; }); } };
  const lowSource = { buffer: {}, commit() { calls.push('source-commit'); }, rollback() { calls.push('source-rollback'); },
    dispose() { calls.push('source-dispose'); lock = null; } };
  const scope = { planetMeshAggregate: true, planetBindingTransaction: null, disposed: false, encoder: null,
    invalidatePrimarySeedSource() {},
    uniformBuffers: [{ eye: 0 }, { eye: 1 }, { eye: 2 }], proSceneBindGroups: [{ initial: true }],
    reliefSourcePolicy: 'legacy', outwardQualificationRequested: false, outwardPacketQualification: null,
    checkOpen() { if (scope.disposed) throw Error('renderer closed'); },
    mutableRigidResources() { scope.checkOpen(); if (scope.encoder) throw Error('renderer must be idle'); },
    qualifyOutwardPacket(packet) { calls.push('qualify'); return { packet }; },
    publishOutwardQualification(value) { scope.outwardPacketQualification = value; calls.push('publish-qualification'); },
    sceneBuffers: { globalReliefBuffer: {},
      preparePlanetMeshScene() { assert.equal(lock, null); lock = 'planet'; calls.push('planet-prepare'); return lowPlanet; },
      prepareGlobalRelief() { assert.equal(lock, null, 'low-level planet lock must retire before source allocation');
        lock = 'source'; calls.push('source-prepare'); return lowSource; },
    },
    proPipelines: { reliefSourceCapability: 'full',
      createSceneBindGroup(uniform, relief, terrain) { calls.push('bind'); return { uniform, relief, terrain }; },
      markReliefPublication() { calls.push('mark-source'); } },
  };
  vm.runInNewContext('this.api=({' + method('async preparePlanetMeshScene(scene, { signal: preparationSignal } = {}) {') + ','
    + method('prepareGlobalRelief(packet, { signal: preparationSignal } = {}) {') + '});', scope);
  return { scope, calls, retirements, lowSource, lowPlanet, lock: () => lock };
}
async function flush() { for (let i = 0; i < 6; i++) await Promise.resolve(); }

test('actual extracted source preparation waits for tracked mesh retirement and never async-commits', async () => {
  const g = setup(), c = g.scope, original = c.proSceneBindGroups;
  const planet = await c.api.preparePlanetMeshScene({});
  assert.equal(c.planetBindingTransaction, planet); assert.equal(g.lock(), 'planet');
  const pending = c.api.prepareGlobalRelief(new Float32Array(16));
  assert.equal(g.retirements.length, 1); assert.ok(!g.calls.includes('source-prepare'));
  assert.equal(c.proSceneBindGroups, original);
  assert.throws(() => planet.commit(), /closed/);
  g.retirements[0].resolve(); const sourceTx = await pending;
  assert.equal(g.lock(), 'source'); assert.equal(c.planetBindingTransaction, null);
  assert.equal(g.calls.filter(v => v === 'source-prepare').length, 1);
  assert.ok(!g.calls.includes('source-commit')); assert.equal(c.proSceneBindGroups, original);
  await sourceTx.whenReady(); assert.ok(!g.calls.includes('source-commit'));
  sourceTx.commit(); assert.ok(g.calls.includes('source-commit'));
  assert.notEqual(c.proSceneBindGroups, original);
  assert.equal(c.proSceneBindGroups.length, 3);
  sourceTx.dispose();
});

test('fence rejection keeps source unallocated and allows explicit retirement retry', async () => {
  const g = setup(), c = g.scope;
  const planet = await c.api.preparePlanetMeshScene({});
  const first = c.api.prepareGlobalRelief(new Float32Array(16)), rejected = assert.rejects(first, /fence failure/);
  g.retirements[0].reject(Error('fence failure')); await rejected;
  assert.equal(c.planetBindingTransaction, planet); assert.equal(g.lock(), 'planet');
  assert.ok(!g.calls.includes('source-prepare'));
  const next = c.api.prepareGlobalRelief(new Float32Array(16));
  assert.equal(g.retirements.length, 2); g.retirements[1].resolve();
  const tx = await next; assert.equal(g.lock(), 'source'); assert.ok(!g.calls.includes('source-commit')); tx.dispose();
});

test('pre-abort does not retire mesh; abort during fence prevents later source allocation', async () => {
  const g = setup(), c = g.scope, planet = await c.api.preparePlanetMeshScene({});
  const before = new AbortController(); before.abort();
  assert.throws(() => c.api.prepareGlobalRelief(new Float32Array(16), { signal: before.signal }), error => error.name === 'AbortError');
  assert.equal(g.retirements.length, 0); assert.equal(c.planetBindingTransaction, planet);
  const during = new AbortController();
  const pending = c.api.prepareGlobalRelief(new Float32Array(16), { signal: during.signal });
  const rejected = assert.rejects(pending, error => error.name === 'AbortError');
  during.abort(); g.retirements[0].resolve(); await rejected;
  assert.equal(c.planetBindingTransaction, null); assert.ok(!g.calls.includes('source-prepare'));
});

test('nested preparation rechecks idle/closed state after fence instead of allocating in a stale async boundary', async () => {
  for (const change of [c => c.encoder = {}, c => c.disposed = true]) {
    const g = setup(), c = g.scope; await c.api.preparePlanetMeshScene({});
    const pending = c.api.prepareGlobalRelief(new Float32Array(16));
    const rejected = assert.rejects(pending, /idle|closed/); change(c);
    g.retirements[0].resolve(); await rejected;
    assert.ok(!g.calls.includes('source-prepare')); assert.ok(!g.calls.includes('source-commit'));
  }
});

test('source transaction rechecks abort at explicit commit and can be disposed without publication', async () => {
  const g = setup(), c = g.scope, abort = new AbortController();
  const tx = c.api.prepareGlobalRelief(new Float32Array(16), { signal: abort.signal });
  assert.equal(typeof tx.commit, 'function'); assert.ok(!g.calls.includes('source-commit'));
  abort.abort(); assert.throws(() => tx.commit(), error => error.name === 'AbortError');
  assert.ok(!g.calls.includes('source-commit')); tx.dispose(); assert.equal(g.lock(), null);
});

test('concurrent source waiters do not bypass the low-level mutual-exclusion lock', async () => {
  const g = setup(), c = g.scope; await c.api.preparePlanetMeshScene({});
  const first = c.api.prepareGlobalRelief(new Float32Array(16));
  const second = c.api.prepareGlobalRelief(new Float32Array(16));
  const rejected = assert.rejects(second, /low-level planet lock/);
  assert.equal(g.retirements.length, 1); g.retirements[0].resolve();
  const tx = await first; await rejected;
  assert.equal(g.calls.filter(v => v === 'source-prepare').length, 1);
  assert.ok(!g.calls.includes('source-commit')); tx.dispose(); await flush();
});
