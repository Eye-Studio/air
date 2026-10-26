import test from 'node:test';
import assert from 'node:assert/strict';
import { createReliefResidency } from '../engine/terrain/relief-residency.mjs';
import { fineReliefPlan } from '../engine/terrain/fine-relief.mjs';

const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function snapshot(lon) {
  const value = { payload: { relief: { detail: fineReliefPlan(46.5, lon) }, packet: new Float32Array([lon]) },
    patch: { queryWorld: () => true }, stream: { disposed: 0, dispose() { this.disposed++; } } };
  return value;
}
function setup(options = {}) {
  const initial = snapshot(9.5), state = { visible: initial, physics: initial.patch, gpu: initial.payload.packet };
  const calls = [];
  const residency = createReliefResidency({ initial,
    load: async options => options.lon,
    build: async lon => snapshot(lon), ...options });
  const args = { terrainPatch: initial.patch, player: { pos: { x: 0, y: 0, z: 0 } } };
  const publication = { physicsArgs: args, requiredPoints: [{ x: 0, y: 0, z: 0 }],
    renderOrigin: { x: 0, y: 0, z: 0 }, validatePatch() {},
    prepareGpu(packet) {
      const previous = state.gpu;
      return { commit() { calls.push('gpu'); state.gpu = packet; },
        rollback() { state.gpu = previous; }, dispose() {} };
    }, adapter: { prepareTerrainPatch({ terrainPatch }) {
      const previous = state.physics;
      return { commit() { calls.push('physics'); state.physics = terrainPatch; },
        rollback() { state.physics = previous; }, dispose() {} };
    } }, onPublish(value) { calls.push('host'); state.visible = value; args.terrainPatch = value.patch; } };
  return { initial, residency, state, publication, calls };
}

test('source, GPU and collision publish only together and old residency retires afterward', async () => {
  const { initial, residency, state, publication, calls } = setup();
  assert.equal(residency.request({ lat: 46.5, lon: 14.5 }), 'loading');
  await settle();
  assert.ok(residency.stats().readyKey);
  assert.equal(state.visible, initial);
  assert.equal(residency.publish(publication), true);
  assert.deepEqual(calls, ['physics', 'gpu', 'host']);
  assert.equal(state.physics, state.visible.patch);
  assert.equal(state.gpu, state.visible.payload.packet);
  assert.equal(initial.stream.disposed, 1);
  residency.dispose();
});

test('GPU commit failure restores CPU, source and collision without retiring live stream', async () => {
  const { initial, residency, state, publication } = setup();
  residency.request({ lat: 46.5, lon: 14.5 }); await settle();
  publication.prepareGpu = () => ({ commit() { throw Error('GPU commit failed'); }, rollback() {}, dispose() {} });
  assert.equal(residency.publish(publication), false);
  assert.equal(state.visible.patch, initial.patch);
  assert.equal(state.physics, initial.patch);
  assert.equal(initial.stream.disposed, 0);
  assert.match(residency.stats().error, /GPU commit failed/);
  residency.dispose();
});

test('failed host publication also restores both committed adapters', async () => {
  const { initial, residency, state, publication } = setup();
  residency.request({ lat: 46.5, lon: 14.5 }); await settle();
  publication.onPublish = value => {
    if (value.payload !== initial.payload) throw Error('host rejected');
    state.visible = value;
  };
  assert.equal(residency.publish(publication), false);
  assert.equal(state.physics, initial.patch);
  assert.equal(state.gpu, initial.payload.packet);
  assert.equal(initial.stream.disposed, 0);
  residency.dispose();
});

test('superseded completion cannot publish, even when the IO ignores abort', async () => {
  const releases = [];
  const { residency, publication } = setup({
    load: options => new Promise(resolve => releases.push(() => resolve(options.lon))),
  });
  residency.request({ lat: 46.5, lon: 14.5 }); await settle();
  residency.request({ lat: 46.5, lon: 19.5 });
  releases.shift()(); await settle();
  assert.equal(residency.stats().readyKey, null);
  releases.shift()(); await settle();
  assert.equal(residency.stats().readyKey, '39/8');
  assert.equal(residency.publish(publication), true);
  residency.dispose();
});

test('moving back to resident data cancels pending candidates, and failed IO waits for explicit retry', async () => {
  let fail = true;
  const { residency } = setup({ load: async options => {
    if (fail) throw Error('offline'); return options.lon;
  } });
  residency.request({ lat: 46.5, lon: 14.5 }); await settle();
  assert.equal(residency.request({ lat: 46.5, lon: 14.5 }), 'failed');
  fail = false; residency.retry();
  residency.request({ lat: 46.5, lon: 14.5 }); await settle();
  assert.ok(residency.stats().readyKey);
  assert.equal(residency.request({ lat: 46.5, lon: 9.5 }), 'resident');
  assert.equal(residency.stats().readyKey, null);
  residency.dispose();
  assert.throws(() => residency.request({ lat: 46.5, lon: 14.5 }), /disposed/);
});
