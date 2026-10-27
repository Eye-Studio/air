import test from 'node:test';
import assert from 'node:assert/strict';
import { createReliefCameraResidency } from '../engine/terrain/relief-camera-residency.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief, fineReliefPlan } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';

const radius = 6371000;
const overview = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
function payload(lat, lon) {
  const plan = fineReliefPlan(lat, lon);
  const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y,
    northPole: 0, southPole: 0, values: new Float32Array(TILE_SIZE ** 2).fill(1500) }));
  const relief = createFineRelief(overview, tiles, { ...plan, radius });
  return { overview, relief, packet: relief.gpuPacket(radius) };
}
const initial = payload(46.5, 9.5), distant = payload(-32.6, -70), next = payload(46.5, 14.5);
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject }; };
const request = (owner, primary = initial, lat = -32.6, lon = -70) => owner.request({ primary, lat, lon });

test('camera updates GPU only once, protects actor packet, restores primary on return', async () => {
  let calls = 0, commits = 0, disposed = 0, installed;
  const before = initial.packet.slice();
  const owner = createReliefCameraResidency({ initial, radius,
    load: async () => { calls++; return distant.relief; }, disposeLoader: () => disposed++ });
  const prepare = packet => ({ commit() { commits++; installed = packet; }, rollback() {}, dispose() {} });
  assert.equal(request(owner, initial, 46.5, 9.5), 'resident');
  assert.equal(calls, 0);
  request(owner); await tick();
  assert.equal(owner.publish(prepare), true);
  assert.equal(installed[0], 2);
  assert.deepEqual(initial.packet, before);
  for (let i = 0; i < 100; i++) { request(owner); assert.equal(owner.publish(prepare), false); }
  assert.equal(calls, 1); assert.equal(commits, 1);
  assert.equal(request(owner, initial, 46.5, 9.5), 'ready');
  owner.publish(prepare); assert.equal(installed, initial.packet);
  owner.dispose(); owner.dispose(); assert.equal(disposed, 1);
});

test('primary publication cancels stale camera load and serializes replacement', async () => {
  const jobs = [];
  const owner = createReliefCameraResidency({ initial, radius, load: (base, options) => {
    const job = { ...deferred(), ...options, base }; jobs.push(job); return job.promise;
  } });
  request(owner); await tick();
  request(owner, next); await tick();
  assert.equal(jobs.length, 1); assert.equal(jobs[0].signal.aborted, true);
  jobs[0].resolve(distant.relief); await tick();
  assert.equal(jobs.length, 2);
  assert.equal(owner.publish(() => { throw Error('stale packet'); }), false);
  jobs[1].resolve(distant.relief); await tick();
  let installed;
  owner.publish(packet => ({ commit() { installed = packet; }, rollback() {}, dispose() {} }));
  assert.equal(installed[11], next.relief.detail.x);
  assert.equal(installed[12], next.relief.detail.y);
  assert.equal(owner.stats().error, null); owner.dispose();
});

test('transfer and GPU failures are bounded until explicit retry; rollback/dispose run', async () => {
  let calls = 0, fail = true, rollback = 0, dispose = 0;
  const owner = createReliefCameraResidency({ initial, radius, load: async () => {
    calls++; if (fail) throw Error('transfer failed'); return distant.relief;
  } });
  request(owner); await tick();
  for (let i = 0; i < 10; i++) assert.equal(request(owner), 'failed');
  assert.equal(calls, 1); fail = false; owner.retry(); request(owner); await tick();
  assert.equal(owner.publish(() => ({ commit() { throw Error('GPU failed'); },
    rollback() { rollback++; }, dispose() { dispose++; } })), false);
  assert.equal(rollback, 1); assert.equal(dispose, 1);
  assert.equal(request(owner), 'failed'); assert.equal(calls, 2);
  owner.retry(); request(owner); await tick();
  owner.dispose(); assert.equal(owner.publish(() => { throw Error('disposed'); }), false);
  assert.throws(() => request(owner), /disposed/);
});

test('returning to primary drains cancelled IO before another camera load', async () => {
  const jobs = [];
  const owner = createReliefCameraResidency({ initial, radius, load: (base, options) => {
    const job = { ...deferred(), ...options }; jobs.push(job); return job.promise;
  } });
  request(owner); await tick();
  request(owner, initial, 46.5, 9.5);
  assert.equal(jobs[0].signal.aborted, true);
  request(owner); await tick(); assert.equal(jobs.length, 1);
  jobs[0].reject(Error('cancelled')); await tick(); assert.equal(jobs.length, 2);
  jobs[1].resolve(distant.relief); await tick();
  assert.equal(owner.stats().error, null); owner.dispose();
});
