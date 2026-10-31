import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { assertOverviewReliefPacket } from '../engine/terrain/relief-source-capability.mjs';
const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const method = source.slice(source.indexOf('      prepareGlobalRelief(packet)'), source.indexOf('      needsReliefRealFrame()'));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture(capability = 'overview-v1') {
  const events = [], pending = deferred(); let ready = true;
  const oldGroups = [{ old: 0 }, { old: 1 }], oldBuffer = {}, nextBuffer = {};
  const context = { Float32Array, Object, Error, AggregateError, disposed: false, encoder: null,
    checkOpen() { if (context.disposed) throw Error('Renderer disposed'); },
    mutableRigidResources() { if (context.disposed || context.encoder) throw Error('Renderer not idle'); },
    window: { EngineReliefSourceCapability: { assertOverviewReliefPacket } },
    uniformBuffers: [{ eye: 0 }, { eye: 1 }], proSceneBindGroups: oldGroups,
    sceneBuffers: {
      globalReliefBuffer: oldBuffer,
      validateGlobalReliefPacket(packet) { events.push('validate'); if (packet[1] !== 1) throw Error('Invalid packet'); },
      prepareGlobalRelief(packet) {
        events.push(['allocate', Array.from(packet)]);
        return { buffer: nextBuffer,
          commit() { events.push('data-commit'); context.sceneBuffers.globalReliefBuffer = nextBuffer; },
          rollback() { events.push('data-rollback'); context.sceneBuffers.globalReliefBuffer = oldBuffer; },
          dispose() { events.push('data-dispose'); } };
      },
    },
    proPipelines: { reliefSourceCapability: capability,
      prepareReliefSourceCapability(value) { events.push(['prepare-source', value]); return pending.promise; },
      createSceneBindGroup(uniform, buffer) { return { uniform, buffer }; },
      markReliefPublication() { events.push('history'); },
    },
  };
  const sourceTx = { isReady: () => ready, whenReady: async () => {},
    commit() { events.push('source-commit'); context.proPipelines.reliefSourceCapability = 'full'; },
    rollback() { events.push('source-rollback'); context.proPipelines.reliefSourceCapability = capability; },
    dispose() { events.push('source-dispose'); } };
  vm.runInNewContext(`this.prepare=({${method}}).prepareGlobalRelief;`, context);
  return { context, events, pending, sourceTx, oldGroups, oldBuffer, nextBuffer,
    setReady: value => { ready = value; } };
}
const fullPacket = () => new Float32Array([3, 1, 4, 2, -5, 10, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const overviewPacket = () => { const p = new Float32Array(24); p.set([1, 1, 4, 2, -5, 10, 1, 0, 0]); return p; };

test('full default keeps synchronous buffer transaction and marks histories on commit and rollback', () => {
  const f = fixture('full'), tx = f.context.prepare(fullPacket());
  assert.equal(typeof tx.then, 'undefined'); assert.equal(f.events[0][0], 'allocate');
  tx.commit(); assert.equal(f.context.sceneBuffers.globalReliefBuffer, f.nextBuffer);
  assert.equal(f.context.proSceneBindGroups.length, 2);
  assert.ok(f.context.proSceneBindGroups.every(x => x.buffer === f.nextBuffer));
  tx.rollback(); assert.equal(f.context.sceneBuffers.globalReliefBuffer, f.oldBuffer);
  assert.equal(f.context.proSceneBindGroups, f.oldGroups); tx.dispose();
  assert.equal(f.events.filter(x => x === 'history').length, 2);
  assert.ok(!f.events.some(x => Array.isArray(x) && x[0] === 'prepare-source'));
});

test('async source preparation owns packet bytes and never locks GPU data buffers before publication', async () => {
  const f = fixture(), p = fullPacket(), prepared = f.context.prepare(p);
  p[0] = 99; assert.deepEqual(f.events, ['validate', ['prepare-source', 'full']]);
  f.context.encoder = {}; f.pending.resolve(f.sourceTx); const tx = await prepared;
  assert.ok(!f.events.some(x => Array.isArray(x) && x[0] === 'allocate'));
  f.context.encoder = null; f.setReady(false); assert.equal(tx.isReady(), false);
  assert.throws(() => tx.commit(), /pending/);
  f.setReady(true); tx.commit();
  const allocation = f.events.find(x => Array.isArray(x) && x[0] === 'allocate'); assert.equal(allocation[1][0], 3);
  assert.ok(f.events.indexOf('source-commit') < f.events.indexOf('data-commit'));
  assert.equal(f.context.proPipelines.reliefSourceCapability, 'full');
  tx.rollback(); assert.equal(f.context.proPipelines.reliefSourceCapability, 'overview-v1');
  assert.equal(f.context.proSceneBindGroups, f.oldGroups); tx.dispose();
});

test('matching overview prepares synchronously but allocates only at idle commit', () => {
  const f = fixture(), tx = f.context.prepare(overviewPacket());
  assert.equal(typeof tx.then, 'undefined'); assert.deepEqual(f.events, ['validate']);
  tx.commit(); assert.equal(f.context.proPipelines.reliefSourceCapability, 'overview-v1'); tx.dispose();
});

test('allocation/bind failure cannot publish a new shader cohort or leak its transaction', async () => {
  const f = fixture(), prepared = f.context.prepare(fullPacket()); f.pending.resolve(f.sourceTx); const tx = await prepared;
  f.context.proPipelines.createSceneBindGroup = () => { throw Error('bind failed'); };
  assert.throws(() => tx.commit(), /bind failed/);
  assert.equal(f.context.proPipelines.reliefSourceCapability, 'overview-v1');
  assert.equal(f.context.proSceneBindGroups, f.oldGroups);
  assert.ok(f.events.includes('data-dispose')); assert.ok(!f.events.includes('source-commit'));
  tx.dispose(); assert.ok(f.events.includes('source-dispose'));
});

test('scene closure after source preparation disposes token without allocating GPU data', async () => {
  const f = fixture(), prepared = f.context.prepare(fullPacket()); f.context.disposed = true;
  f.pending.resolve(f.sourceTx); await assert.rejects(prepared, /disposed/);
  assert.ok(f.events.includes('source-dispose')); assert.ok(!f.events.some(x => Array.isArray(x) && x[0] === 'allocate'));
});
