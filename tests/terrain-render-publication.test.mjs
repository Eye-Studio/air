import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createTerrainMeshResidency } from '../rhi/terrain-mesh-residency.mjs';
const script = readFileSync(new URL('../env/browser/terrain-stream.js', import.meta.url), 'utf8');
const packed = x => ({ positions: new Float32Array([x, 0, -2, x + 1, 0, -2, x, 1, -2]),
  indices: new Uint32Array([0, 1, 2]), errorMeters: 0, sourceErrorMeters: 0,
  quantizationErrorMeters: 0, constructionErrorMeters: 0, linearErrorScale: 1 });
const descriptor = source => ({ source, revision: 0, lod: 0, renderOrigin: [6371000, 0, 0] });
async function fixture() {
  const order = [], old = { verticalDatum: { input: 'egm2008-orthometric' }, grid: { halfExtent: 8, spacing: 2 } };
  const next = { queryWorld: () => ({}) }, candidate = { patch: next, token: {} };
  let ready = candidate, physics = old, host = old;
  const apis = { EngineTerrainHeightGrid: { EGM2008_VERTICAL_DATUM: {} },
    EngineTerrainRegionalStream: { create: () => ({ peekReady: () => ready,
      consumeReady(token) { assert.equal(token, candidate.token); order.push('consume'); ready = null; },
      stats: () => ({}), dispose() {} }) },
    EngineTerrainGpuPacket: { packCollection() { order.push('validate'); } } };
  const context = vm.createContext({ window: {}, console, AbortController });
  vm.runInContext(script, context);
  const stream = await context.window.EngineBrowserTerrainStream.create({ apis, initialPatch: old,
    globalRelief: { sampleHeight: () => 0 } });
  const adapter = { prepareTerrainPatch() {
    order.push('physics.prepare'); return {
      commit() { order.push('physics.commit'); physics = next; },
      rollback() { order.push('physics.rollback'); physics = old; }, dispose() { order.push('physics.dispose'); } };
  } };
  const args = { physicsArgs: { terrainPatch: old }, requiredPoints: [{ x: 0, y: 0, z: 0 }],
    renderOrigin: { x: 6371008, y: 4, z: 8 }, adapter,
    onPublish(patch) { order.push(patch === next ? 'host.next' : 'host.old'); host = patch; } };
  return { old, next, stream, args, order, state: () => ({ physics, host, ready }) };
}

test('ordinary terrain stream publishes rendering and physics in one synchronous cohort', async () => {
  const f = await fixture();
  f.args.prepareRender = (patch, options) => {
    assert.equal(patch, f.next); assert.equal(options.previousPatch, f.old);
    assert.equal(options.renderOrigin, f.args.renderOrigin);
    f.order.push('render.prepare'); return {
      commit() { f.order.push('render.commit'); }, rollback() { f.order.push('render.rollback'); },
      dispose() { f.order.push('render.dispose'); } };
  };
  assert.equal(f.stream.publish(f.args), true);
  assert.deepEqual(f.order, ['validate','render.prepare','physics.prepare','physics.commit',
    'render.commit','host.next','consume','render.dispose','physics.dispose']);
  assert.deepEqual(f.state(), { physics: f.next, host: f.next, ready: null });
});

test('failed resident render commit rolls back physics and keeps leased candidate alive', async () => {
  const f = await fixture(), destroyed = [];
  const owner = createTerrainMeshResidency({ maxBytes: 192,
    allocate: packet => ({ data: packet.data.slice() }), destroy: buffer => destroyed.push(buffer) });
  const initial = owner.prepare(descriptor(f.old), packed(0)); initial.commit(); initial.dispose();
  let lease;
  f.args.prepareRender = patch => {
    const tx = owner.prepare(descriptor(patch), packed(10));
    return { commit() { tx.commit(); lease = owner.acquire(); throw Error('bind publication failed'); },
      rollback: () => tx.rollback(), dispose: () => tx.dispose() };
  };
  assert.equal(f.stream.publish(f.args), false);
  assert.equal(f.state().physics, f.old); assert.equal(f.state().host, f.old);
  assert.ok(f.state().ready);
  assert.equal(owner.stats().active.source, f.old);
  assert.equal(owner.stats().bytes, 96); assert.equal(destroyed.length, 0);
  assert.match(f.stream.stats().error, /bind publication failed/);
  lease.release(Promise.resolve()); await owner.whenIdle();
  assert.equal(destroyed.length, 1);
  owner.dispose(); await owner.whenIdle();
});

test('host callback failure restores both cohorts and does not consume ready source', async () => {
  const f = await fixture(); let render = f.old, disposed = 0;
  f.args.prepareRender = () => ({ commit() { render = f.next; }, rollback() { render = f.old; }, dispose() { disposed++; } });
  const normal = f.args.onPublish;
  f.args.onPublish = patch => { normal(patch); if (patch === f.next) throw Error('host failed'); };
  assert.equal(f.stream.publish(f.args), false);
  assert.equal(render, f.old); assert.equal(f.state().physics, f.old); assert.equal(f.state().host, f.old);
  assert.ok(f.state().ready); assert.equal(disposed, 1);
  assert.equal(f.stream.stats().published, 0);
});

test('prepare failure cannot create physics and malformed/async callbacks are rejected', async () => {
  for (const prepareRender of [() => { throw Error('GPU budget'); }, () => null,
    () => Promise.resolve(null), () => ({ dispose() {} }), () => 42, () => ({ dispose: 1 })]) {
    const f = await fixture(); f.args.prepareRender = prepareRender;
    assert.equal(f.stream.publish(f.args), false);
    assert.deepEqual(f.order, ['validate']);
    assert.equal(f.state().physics, f.old); assert.ok(f.state().ready);
  }
  const f = await fixture();
  assert.throws(() => f.stream.publish({ ...f.args, prepareRender: 1 }), /callback/);
});

test('rollback failures do not prevent attempts to restore physics and host', async () => {
  const f = await fixture();
  f.args.prepareRender = () => ({ commit() { throw Error('commit broke'); },
    rollback() { throw Error('rollback broke'); }, dispose() {} });
  assert.equal(f.stream.publish(f.args), false);
  assert.equal(f.state().physics, f.old); assert.equal(f.state().host, f.old);
  assert.match(f.stream.stats().error, /commit broke; rollback broke/);
});

test('partially failed physics commit is rolled back and cannot publish prepared rendering', async () => {
  const f = await fixture(); let physical = f.old, renderCommits = 0, renderDisposals = 0;
  f.args.adapter.prepareTerrainPatch = () => ({
    commit() { physical = f.next; throw Error('physics commit failed'); },
    rollback() { physical = f.old; }, dispose() {} });
  f.args.prepareRender = () => ({ commit() { renderCommits++; }, rollback() {}, dispose() { renderDisposals++; } });
  assert.equal(f.stream.publish(f.args), false);
  assert.equal(physical, f.old); assert.equal(renderCommits, 0); assert.equal(renderDisposals, 1);
  assert.equal(f.state().host, f.old); assert.ok(f.state().ready);
});

test('async render methods reject before physics; promise-returning commits cannot consume the source', async () => {
  for (const name of ['commit', 'rollback', 'dispose']) {
    const f = await fixture(); const tx = { commit() {}, rollback() {}, dispose() {} };
    tx[name] = async () => {};
    f.args.prepareRender = () => tx;
    assert.equal(f.stream.publish(f.args), false);
    assert.deepEqual(f.order, ['validate']); assert.equal(f.state().physics, f.old);
  }
  const f = await fixture(); let rolledBack = false;
  f.args.prepareRender = () => ({ commit: () => Promise.resolve(), rollback() { rolledBack = true; }, dispose() {} });
  assert.equal(f.stream.publish(f.args), false);
  assert.equal(rolledBack, true); assert.equal(f.state().physics, f.old); assert.ok(f.state().ready);
  assert.match(f.stream.stats().error, /commit must be synchronous/);
});

test('committed finalization failure remains visible without pretending publication did not happen', async () => {
  for (const dispose of [() => { throw Error('cleanup failed'); }, () => Promise.reject(Error('late cleanup failed'))]) {
    const f = await fixture();
    f.args.prepareRender = () => ({ commit() {}, rollback() {}, dispose });
    assert.equal(f.stream.publish(f.args), true);
    assert.equal(f.state().physics, f.next); assert.equal(f.state().host, f.next); assert.equal(f.state().ready, null);
    assert.equal(f.stream.stats().published, 1);
    assert.equal(f.stream.stats().cleanupFailures, 1);
    assert.match(f.stream.stats().cleanupError, /cleanup failed|dispose must be synchronous/);
    assert.match(f.stream.stats().error, /cleanup failed|dispose must be synchronous/);
  }
});

test('without optional render adapter the ordinary path has no new allocation or preparation', async () => {
  const f = await fixture(); assert.equal(f.stream.publish(f.args), true);
  assert.deepEqual(f.order, ['validate','physics.prepare','physics.commit','host.next','consume','physics.dispose']);
});
