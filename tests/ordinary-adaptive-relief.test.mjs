import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chooseReliefSourcePolicy as choose } from '../env/browser/relief-source-policy.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';

const radius = 6371000, full = { capability: 'full', mode: 'legacy' };
const parent = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
function point(longitude, value) {
  const bytes = new Uint8Array(9 * 7 * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < 63; i++) view.setFloat32(i * 4, value, true);
  const field = createPointHeightField(bytes, { width: 9, height: 7, origin: [longitude, 23.01],
    step: [.001, -.001], grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326,
    verticalCrs: 3855, units: 'metres' }, { blendCells: 2 });
  return createPointRelief(parent, field, { radius });
}
const actor = point(0, 220), camera = point(.008, 400);
const v3 = actor.gpuPacket(radius);
const v4 = composePointReliefCamera(actor, camera, { radius, moatCells: 2 }).gpuPacket(radius);
const regional = new Float32Array(24 + 602 * 602);
regional.set([1, 1, 4, 2, -100, 100, 2, 0, 0, 24, 602, 35, 12, .5, 10800]);
const input = (packet, extra = {}) => ({ precisionQA: false, globalRelief: true, packet,
  location: { hostname: 'airengine.tech', search: '' }, ordinaryAdaptive: true, ...extra });

test('admitted ordinary route selects only strict detailed schemas without mutating input', () => {
  for (const hostname of ['airengine.tech', 'localhost', '192.168.2.80']) {
    for (const [packet, capability] of [[parent.gpuPacket(radius), 'regional-v1'], [regional, 'regional-v1'], [v3, 'single-point-v3'], [v4, 'point-pair-v3-v4']]) {
      const before = packet.slice();
      const result = choose(input(packet, { location: { hostname, search: '' } }));
      assert.deepEqual(result, { capability, mode: 'adaptive' });
      assert.ok(Object.isFrozen(result)); assert.deepEqual(packet, before);
    }
  }
});

test('ordinary fallback never starts overview or erases unsupported geometry', () => {
  const malformedRegional = regional.slice(); malformedRegional[10] = 601;
  const paddedRegional = new Float32Array(regional.length + 4); paddedRegional.set(regional);
  const parent2 = v4.slice(); parent2[parent2[15]] = 2;
  const padded = new Float32Array(v4.length + 4); padded.set(v4);
  const poison = v3.slice(); poison[poison[15] + 3] = NaN;
  for (const packet of [null, undefined, [], {}, new Float32Array(0), parent2, padded, poison,
    malformedRegional, paddedRegional]) {
    assert.deepEqual(choose(input(packet)), full);
  }
  assert.deepEqual(choose(input(v3, { globalRelief: false })), full);
  assert.deepEqual(choose(input(v3, { ordinaryAdaptive: false })), full);
  const omitted = input(v3); delete omitted.ordinaryAdaptive;
  assert.deepEqual(choose(omitted), full);
});

test('public opt-out and private QA retain their distinct policies', () => {
  const coarse = parent.gpuPacket(radius);
  for (const packet of [coarse, regional]) {
    assert.deepEqual(choose(input(packet, { precisionQA: true })), full);
    assert.deepEqual(choose(input(packet, { ordinaryAdaptive: false })), full);
    assert.deepEqual(choose(input(packet, { location: { hostname: 'airengine.tech', search: '?reliefSourceCohorts=0' } })), full);
  }
  for (const extra of [{ globalRelief: false }, { ordinaryAdaptive: false }, { precisionQA: true },
    { location: { hostname: 'airengine.tech', search: '?reliefSourceCohorts=0' } }]) {
    assert.deepEqual(choose(input(regional, extra)), full);
  }
  for (const search of ['?reliefSourceCohorts=0', '?reliefSourceCohorts=1&reliefSourceCohorts=0']) {
    assert.deepEqual(choose(input(v3, { location: { hostname: 'airengine.tech', search } })), full);
  }
  const search = '?framePerf=1&reliefSourceCohorts=1&reliefPointPair=1';
  assert.deepEqual(choose(input(v3, { location: { hostname: 'localhost', search } })),
    { capability: 'point-pair-v3-v4', mode: 'point-pair' });
  assert.deepEqual(choose(input(v3, { precisionQA: true })), full);
});

test('ordinary permission rejects ambiguous truthy flags', () => {
  for (const ordinaryAdaptive of [null, 0, 1, 'true']) assert.throws(() => choose(input(v3, { ordinaryAdaptive })), /Boolean relief policy/);
});

test('only an explicitly deferred overview permits adaptive startup without a packet', () => {
  const deferred = { deferredOverview: true };
  assert.deepEqual(choose(input(undefined, deferred)), { capability: 'regional-v1', mode: 'adaptive' });
  for (const extra of [{ globalRelief: false }, { precisionQA: true }, { ordinaryAdaptive: false },
    { location: { hostname: 'localhost', search: '?reliefSourceCohorts=0' } }]) {
    assert.deepEqual(choose(input(undefined, { ...deferred, ...extra })), { capability: 'full', mode: 'legacy' });
  }
});

test('game admits dry Earth, Rocket and Orbit to the same schema optimization, not water scenes', () => {
  const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const expression = source.match(/ordinaryAdaptive: ([^\n]+),/)[1];
  const allowed = new Function('ACTIVE_SCENE', 'rocketMission', 'waterBodies', 'return ' + expression);
  for (const scene of ['earth', 'orbit', 'lab-room', 'lake', 'water-glass']) {
    for (const rocket of [false, true]) for (const water of [[], [{}]]) {
      assert.equal(allowed(scene, rocket, water), (scene === 'earth' || scene === 'orbit') && water.length === 0);
    }
  }
});
