import test from 'node:test';
import assert from 'node:assert/strict';
import { createReliefCameraResidency } from '../engine/terrain/relief-camera-residency.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief, fineReliefPlan } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { pointReliefPlan } from '../engine/terrain/point-relief-demand.mjs';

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

test('view query snapshot follows GPU publication, never a merely loaded or rejected field', async () => {
  const owner = createReliefCameraResidency({ initial, radius, protectPrimary: false,
    pointDetail: false, load: async () => distant.relief });
  const before = owner.viewSurface();
  assert.equal(before, initial, 'initial source is the exact actor payload');
  assert.equal(before.relief, initial.relief); assert.equal(before.packet, initial.packet);
  assert.equal(owner.viewSurface(), before, 'stable identity enables exact-ray reuse');
  request(owner); await tick();
  assert.equal(owner.viewSurface(), before, 'ready is not published');
  let rejectedSource;
  assert.equal(owner.publish((packet, { source }) => {
    rejectedSource = source;
    assert.equal(source.packet, packet); assert.equal(source.relief, distant.relief);
    assert.ok(Object.isFrozen(source)); assert.equal(owner.viewSurface(), before);
    return { commit() { throw Error('GPU rejected'); }, rollback() {
      assert.equal(owner.viewSurface(), before);
    }, dispose() {} };
  }), false);
  assert.equal(owner.viewSurface(), before, 'GPU rollback preserves CPU IO generation');
  owner.retry(); request(owner); await tick();
  let packet, preparedSource;
  assert.equal(owner.publish((value, { source }) => {
    preparedSource = source;
    assert.notEqual(source, rejectedSource, 'retry has its own candidate identity');
    assert.equal(owner.viewSurface(), before);
    return { commit() { packet = value; }, dispose() {} };
  }), true);
  const accepted = owner.viewSurface();
  assert.equal(accepted, preparedSource, 'commit adopts the pre-existing preparation source');
  assert.equal(accepted.relief, distant.relief); assert.equal(accepted.packet, packet);
  assert.notEqual(accepted, before); assert.ok(Object.isFrozen(accepted));
  owner.request({ primary: next, lat: 46.5, lon: 14.5 });
  assert.equal(owner.viewSurface(), next, 'primary change adopts the exact actor payload');
  assert.equal(owner.viewSurface().relief, next.relief, 'actor already installed its own primary packet');
  assert.equal(owner.viewSurface().packet, next.packet);
  owner.dispose();
});

test('camera source identity survives async preparation and readiness before publication', async () => {
  const owner = createReliefCameraResidency({ initial, radius, protectPrimary: false,
    pointDetail: false, load: async () => distant.relief });
  request(owner); await tick();
  const pending = deferred(); let source, ready = false, prepares = 0;
  const prepare = (packet, options) => {
    prepares++; source = options.source;
    assert.equal(source.packet, packet); assert.equal(source.relief, distant.relief);
    assert.ok(Object.isFrozen(source)); assert.equal(owner.viewSurface(), initial);
    return pending.promise;
  };
  assert.equal(owner.publish(prepare), false);
  assert.equal(owner.publish(prepare), false);
  pending.resolve({ isReady() { assert.equal(owner.viewSurface(), initial); return ready; },
    commit() { assert.equal(owner.viewSurface(), initial); }, dispose() {} });
  await owner.whenIdle();
  for (let i = 0; i < 3; i++) {
    assert.equal(owner.publish(prepare), false);
    assert.equal(owner.viewSurface(), initial);
  }
  ready = true; assert.equal(owner.publish(prepare), true);
  assert.equal(prepares, 1); assert.equal(owner.viewSurface(), source);
  assert.equal(request(owner, initial, 46.5, 9.5), 'ready');
  assert.equal(owner.publish((packet, options) => {
    assert.equal(options.source, initial); assert.equal(packet, initial.packet);
    assert.equal(owner.viewSurface(), source);
    return { commit() {}, dispose() {} };
  }), true);
  assert.equal(owner.viewSurface(), initial);
  owner.dispose(); await owner.whenIdle();
});

test('actorless Orbit upgrades an overview to real fine relief and restores the parent at a pole', async () => {
  const primary = { overview, relief: overview, packet: overview.gpuPacket(radius) };
  const original = primary.packet.slice();
  let loads = 0, installed;
  const owner = createReliefCameraResidency({ initial: primary, radius,
    protectPrimary: false, pointDetail: false,
    load: async (base, options) => {
      assert.equal(base, overview); assert.equal(options.point, null); loads++;
      return distant.relief;
    } });
  assert.equal(request(owner, primary), 'loading'); await tick();
  assert.equal(owner.publish(packet => ({ commit() { installed = packet; }, dispose() {} })), true);
  assert.deepEqual(installed, distant.packet);
  assert.equal(installed[10], 602, 'real fine window, not overview-only publication');
  assert.deepEqual(primary.packet, original);
  assert.equal(request(owner, primary), 'resident'); assert.equal(loads, 1);
  assert.equal(request(owner, primary, 90, 0), 'ready');
  owner.publish(packet => ({ commit() { installed = packet; }, dispose() {} }));
  assert.equal(installed, primary.packet);
  owner.dispose();
});

test('actorless camera can install point detail even inside the ordinary protected actor rectangle', async () => {
  const lat = 46.5, lon = 9.5, bytes = new Uint8Array(9 * 9 * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < 81; i++) view.setFloat32(i * 4, 2400, true);
  const field = createPointHeightField(bytes, { width: 9, height: 9,
    origin: [lon - 4 / 3600, lat + 4 / 3600], step: [1 / 3600, -1 / 3600],
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 2 });
  const camera = createPointRelief(initial.relief, field, { radius });
  let installed;
  const owner = createReliefCameraResidency({ initial, radius, protectPrimary: false, pointDetail: true,
    load: async () => camera });
  assert.equal(request(owner, initial, lat, lon), 'loading'); await tick();
  owner.publish(packet => ({ commit() { installed = packet; }, dispose() {} }));
  assert.deepEqual(installed, camera.gpuPacket(radius));
  assert.equal(owner.pointFrames({ bodyCenter: [0, 0, 0], renderOrigin: [1e12, 0, 0] }).length, 32);
  assert.equal(owner.request({ primary: initial, lat, lon, metresPerPixel: 40 }), 'ready');
  owner.publish(packet => ({ commit() { installed = packet; }, dispose() {} }));
  assert.equal(installed, initial.packet); assert.equal(owner.pointFrames({}), null);
  owner.dispose();
  assert.throws(() => createReliefCameraResidency({ initial, radius, protectPrimary: 0 }), /protection policy/);
});

test('camera acquires a second point window inside the SAME coarse key, preserves actor and restores frames', async () => {
  const point = (lat, lon, value) => {
    const plan = pointReliefPlan(lat, lon), bytes = new Uint8Array(9 * 9 * 4), view = new DataView(bytes.buffer);
    for (let i = 0; i < 81; i++) view.setFloat32(i * 4, value, true);
    const field = createPointHeightField(bytes, { width: 9, height: 9, origin: [lon - 4 / 3600, lat + 4 / 3600],
      step: [1 / 3600, -1 / 3600], grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 2 });
    return Object.freeze({ ...createPointRelief(initial.relief, field, { radius }), pointRegion: plan });
  };
  const actor = point(46.5, 9.5, 200), camera = point(46.5, 9.7, 600);
  const primary = { ...initial, relief: actor, packet: actor.gpuPacket(radius) }, before = primary.packet.slice();
  const frame = { bodyCenter: [0, 0, 0], renderOrigin: [10, 20, 30] };
  const calls = []; let installed;
  const owner = createReliefCameraResidency({ initial: primary, radius,
    load: async (overview, options) => { calls.push(options); return camera; } });
  assert.equal(request(owner, primary, 46.5, 9.5), 'resident');
  assert.equal(owner.pointFrames(frame).length, 32);
  assert.equal(request(owner, primary, 46.5, 9.7), 'loading'); await tick();
  assert.equal(calls.length, 1); assert.equal(calls[0].point.key, camera.pointRegion.key);
  assert.equal(owner.publish(() => ({ commit() { throw Error('GPU failed'); }, rollback() {}, dispose() {} })), false);
  assert.equal(owner.pointFrames(frame).length, 32, 'failed publication retains original frame owner');
  owner.retry(); request(owner, primary, 46.5, 9.7); await tick();
  assert.equal(owner.publish(packet => ({ commit() { installed = packet; }, rollback() {}, dispose() {} })), true);
  assert.equal(installed[0], 4); assert.equal(owner.pointFrames(frame).length, 64);
  assert.equal(owner.stats().primaryPointActive, true);
  assert.equal(owner.stats().cameraPointActive, true);
  assert.deepEqual(owner.stats().cameraPointCenter, camera.pointField.center);
  assert.deepEqual(primary.packet, before);
  request(owner, primary, 46.5, 9.5); owner.publish(packet => ({ commit() { installed = packet; }, rollback() {}, dispose() {} }));
  assert.equal(installed, primary.packet); assert.equal(owner.pointFrames(frame).length, 32);
  assert.equal(owner.stats().cameraPointActive, false);
  assert.equal(owner.stats().cameraPointCenter, null);
  assert.equal(owner.request({ primary, lat: 46.5, lon: 9.7, distance: 100000 }), 'resident');
  assert.throws(() => owner.request({ primary, lat: 46.5, lon: 9.7, distance: NaN }), /distance/);
  assert.equal(owner.request({ primary, lat: 46.5, lon: 9.7, distance: 1e6, metresPerPixel: 20 }), 'loading',
    'telephoto can require point detail despite a large slant distance');
  assert.equal(owner.request({ primary, lat: 46.5, lon: 9.7, metresPerPixel: 34 }), 'loading', 'pixel hysteresis retains interest');
  assert.equal(owner.request({ primary, lat: 46.5, lon: 9.7, metresPerPixel: 40 }), 'resident');
  assert.throws(() => owner.request({ primary, lat: 46.5, lon: 9.7, metresPerPixel: -1 }), /footprint/);
  owner.dispose();
});

test('ETOPO startup can acquire remote camera point detail without changing actor support', async () => {
  const lat = -32.6, lon = -70, bytes = new Uint8Array(9 * 9 * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < 81; i++) view.setFloat32(i * 4, 2300, true);
  const field = createPointHeightField(bytes, { width: 9, height: 9,
    origin: [lon - 4 / 3600, lat + 4 / 3600], step: [1 / 3600, -1 / 3600],
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 2 });
  const camera = createPointRelief(distant.relief, field, { radius });
  const before = initial.packet.slice(); let calls = 0, installed;
  const owner = createReliefCameraResidency({ initial, radius, pointDetail: true,
    load: async (base, options) => {
      calls++; assert.equal(options.point.key, pointReliefPlan(lat, lon).key); return camera;
    } });
  assert.equal(request(owner), 'loading'); await tick();
  assert.equal(owner.publish(packet => ({ commit() { installed = packet; }, dispose() {} })), true);
  assert.equal(installed[0], 3);
  assert.equal(owner.pointFrames({ bodyCenter: [0, 0, 0], renderOrigin: [1e12, 0, 0] }).length, 32);
  assert.deepEqual(initial.packet, before);
  assert.equal(calls, 1);
  // Flying high restores the exact primary packet, not a resampled substitute.
  assert.equal(owner.request({ primary: initial, lat: 46.5, lon: 9.5, distance: 1e6 }), 'ready');
  owner.publish(packet => ({ commit() { installed = packet; }, dispose() {} }));
  assert.equal(installed, initial.packet); assert.equal(owner.pointFrames({}), null);
  owner.dispose();
});

test('explicit camera point policy OFF does not acquire same-parent point detail', async () => {
  let loads = 0;
  const owner = createReliefCameraResidency({ initial, radius, pointDetail: false,
    load: async () => { loads++; throw Error('point IO must not start'); } });
  assert.equal(owner.request({ primary: initial, lat: 46.5, lon: 9.7, metresPerPixel: 1 }), 'resident');
  await tick(); assert.equal(loads, 0); owner.dispose();
  assert.throws(() => createReliefCameraResidency({ initial, radius, pointDetail: 'yes' }), /policy/);
});

test('loaded but protected camera point data is not reported as active terrain', async () => {
  const bytes = new Uint8Array(9 * 9 * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < 81; i++) view.setFloat32(i * 4, 2300, true);
  const field = createPointHeightField(bytes, { width: 9, height: 9,
    origin: [9.7 - 4 / 3600, 46.5 + 4 / 3600], step: [1 / 3600, -1 / 3600],
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 2 });
  const camera = createPointRelief(initial.relief, field, { radius });
  const owner = createReliefCameraResidency({ initial, radius, pointDetail: true, load: async () => camera });
  assert.equal(request(owner, initial, 46.5, 9.7), 'loading'); await tick();
  assert.equal(owner.publish(() => ({ commit() {}, dispose() {} })), true);
  assert.ok(owner.stats().residentKey.includes('terrain/'));
  assert.equal(owner.stats().cameraPointActive, false, 'resident demand key is not proof of installed point data');
  assert.equal(owner.stats().primaryPointActive, false);
  assert.equal(owner.stats().cameraPointCenter, null);
  assert.equal(owner.pointFrames({}), null);
  owner.dispose();
});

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

test('camera retry reopens its source adapter but cannot revive a disposed scene', async () => {
  let unavailable = true, loads = 0, retries = 0;
  const owner = createReliefCameraResidency({ initial, radius,
    load: async () => { loads++; if (unavailable) throw Error('source offline'); return distant.relief; },
    retryLoader() { retries++; unavailable = false; },
  });
  request(owner); await tick();
  assert.equal(request(owner), 'failed');
  assert.equal(loads, 1);
  owner.retry(); request(owner); await tick();
  assert.equal(owner.publish(() => ({ commit() {}, dispose() {} })), true);
  assert.equal(loads, 2); assert.equal(retries, 1);
  owner.dispose();
  assert.throws(() => owner.retry(), /disposed/);
  assert.equal(retries, 1);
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
