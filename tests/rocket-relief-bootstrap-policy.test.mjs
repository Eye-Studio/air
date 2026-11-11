import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseReliefSourcePolicy as choose } from '../env/browser/relief-source-policy.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';

const radius = 6371000;
const full = { capability: 'full', mode: 'legacy' };
const pair = { capability: 'point-pair-v3-v4', mode: 'point-pair' };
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
const input = (packet, extra = {}) => ({ precisionQA: false, globalRelief: true, packet,
  location: { hostname: 'airengine.tech', search: '' }, ordinaryAdaptive: true,
  preferPointPair: true, ...extra });
const local = search => ({ hostname: 'localhost', search });
const explicit = '?framePerf=1&reliefSourceCohorts=1';

test('candidate selects frozen pair policy for valid v3/v4 without changing packet bytes', () => {
  assert.equal(v3[0], 3); assert.equal(v4[0], 4);
  for (const packet of [v3, v4]) for (const hostname of ['airengine.tech', 'localhost', '192.168.2.80']) {
    const before = new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength).slice();
    const result = choose(input(packet, { location: { hostname, search: '' } }));
    assert.deepEqual(result, pair); assert.ok(Object.isFrozen(result));
    assert.deepEqual(new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength), before);
  }
});

test('omitted, undefined and false preference preserve existing adaptive defaults', () => {
  for (const [packet, capability] of [[v3, 'single-point-v3'], [v4, 'point-pair-v3-v4']]) {
    for (const preferPointPair of [undefined, false]) {
      assert.deepEqual(choose(input(packet, { preferPointPair })), { capability, mode: 'adaptive' });
    }
    const omitted = input(packet); delete omitted.preferPointPair;
    assert.deepEqual(choose(omitted), { capability, mode: 'adaptive' });
  }
});

test('preference cannot bypass precision, ordinary admission, global disable or exact cohort opt-out', () => {
  for (const packet of [v3, v4]) {
    for (const extra of [{ precisionQA: true }, { ordinaryAdaptive: false }, { globalRelief: false }]) {
      assert.deepEqual(choose(input(packet, extra)), full);
    }
    const omitted = input(packet); delete omitted.ordinaryAdaptive;
    assert.deepEqual(choose(omitted), full);
    for (const search of ['?reliefSourceCohorts=0', '?reliefSourceCohorts=1&reliefSourceCohorts=0',
      '?reliefSourceCohorts=0&reliefSourceCohorts=1', '?reliefSourceCohorts=%30']) {
      assert.deepEqual(choose(input(packet, { location: { hostname: 'airengine.tech', search } })), full);
    }
    for (const value of ['00', 'false', '', '0x0', '0%20']) {
      assert.deepEqual(choose(input(packet, { location: local('?reliefSourceCohorts=' + value) })), pair);
    }
  }
});

test('explicit local QA retains precedence, including legacy and adaptive overrides', () => {
  for (const [packet, capability] of [[v3, 'single-point-v3'], [v4, 'point-pair-v3-v4']]) {
    for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
      for (const [suffix, expected] of [
        ['', packet === v3 ? { capability, mode: 'legacy' } : full],
        ['&reliefPointPair=0', packet === v3 ? { capability, mode: 'legacy' } : full],
        ['&reliefPointPair=adaptive', { capability, mode: 'adaptive' }],
        ['&reliefPointPair=1', pair],
      ]) {
        const location = { hostname, search: explicit + suffix };
        assert.deepEqual(choose(input(packet, { location })), expected);
        assert.deepEqual(choose(input(packet, { location, ordinaryAdaptive: false })), expected);
        assert.deepEqual(choose(input(packet, { location, globalRelief: false })), full);
        assert.deepEqual(choose(input(packet, { location, precisionQA: true })), full);
        assert.deepEqual(choose(input(packet, { location: { ...location,
          search: location.search + '&qa=planet-shadows' }, precisionQA: true })), expected);
      }
    }
  }
  // Existing explicit-QA first-value precedence is not an ordinary admission rule.
  assert.deepEqual(choose(input(v3, { location: local(explicit + '&reliefSourceCohorts=0') })),
    { capability: 'single-point-v3', mode: 'legacy' });
});

test('missing startup and v1 overview/fine selection are unchanged', () => {
  const fine = new Float32Array(24 + 602 * 602);
  fine.set([1, 1, 4, 2, -100, 100, 2, 0, 0, 24, 602, 35, 12, .5, 10800]);
  for (const packet of [undefined, null, parent.gpuPacket(radius), fine]) {
    const expected = packet ? { capability: 'regional-v1', mode: 'adaptive' } : full;
    assert.deepEqual(choose(input(packet)), expected);
    assert.deepEqual(choose(input(packet)), choose(input(packet, { preferPointPair: false })));
    for (const suffix of ['', '&reliefPointPair=adaptive', '&reliefPointPair=1']) {
      const location = local(explicit + suffix);
      assert.deepEqual(choose(input(packet, { location })),
        choose(input(packet, { location, preferPointPair: false })));
    }
  }
});

test('malformed point packets preserve full fallback and input bytes', () => {
  const parent2 = v4.slice(); parent2[parent2[15]] = 2;
  const poison = v3.slice(); poison[poison[15] + 3] = NaN;
  const summary = v3.slice(); summary[summary[15] + 34] = 1;
  const cameraPoison = v4.slice(); cameraPoison[cameraPoison[cameraPoison[15] + 37] + 32] = 0;
  const padded = new Float32Array(v4.length + 4); padded.set(v4);
  for (const packet of [[], {}, new Float32Array(0), new Float32Array([3]), new Float32Array([4]),
    parent2, poison, summary, cameraPoison, padded, Array.from(v3)]) {
    const before = structuredClone(packet);
    assert.deepEqual(choose(input(packet)), full);
    assert.deepEqual(choose(input(packet)), choose(input(packet, { preferPointPair: false })));
    assert.deepEqual(packet, before);
  }
});

test('invalid preference is rejected strictly before early returns or QA overrides', () => {
  for (const preferPointPair of [null, 0, 1, NaN, '', 'true', 'false', [], {}, new Boolean(true), () => true]) {
    for (const extra of [{}, { globalRelief: false }, { precisionQA: true },
      { ordinaryAdaptive: false }, { location: local(explicit + '&reliefPointPair=1') }]) {
      assert.throws(() => choose(input(v3, { ...extra, preferPointPair })), TypeError);
    }
  }
});
