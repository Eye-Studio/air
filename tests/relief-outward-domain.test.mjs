import test from 'node:test';
import assert from 'node:assert/strict';
import { createPointHeightField, pointFieldFrameCoordinate } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { assertSinglePointReliefPacket, assertPointPairReliefPacket } from '../engine/terrain/relief-source-capability.mjs';

const R = 6371000;
function fixture(sample = (x) => x >= 5 ? 1000 : 0) {
  const values = Float32Array.from({ length: 81 }, (_, i) => sample(i % 9, Math.floor(i / 9)));
  const field = createPointHeightField(new Uint8Array(values.buffer), {
    width: 9, height: 9, origin: [-.004, .004], step: [.001, -.001],
    grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326,
    verticalCrs: 3855, units: 'metres',
  }, { blendCells: 1 });
  const parent = decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8)));
  const relief = createPointRelief(parent, field, { radius: R });
  const packet = relief.gpuPacket(R, { bodyCenter: [0, 0, -R], renderOrigin: [0, 0, 0] });
  return { packet, field, values };
}
function payloadFacts(p) {
  const d = p[15], w = p[d + 11], h = p[d + 15], start = p[d + 2];
  let min = Infinity, max = -Infinity, dx = 0, dy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, v = p[start + i]; min = Math.min(min, v); max = Math.max(max, v);
    if (x) dx = Math.max(dx, Math.abs(v - p[start + i - 1]));
    if (y) dy = Math.max(dy, Math.abs(v - p[start + i - w]));
  }
  return { min, max, dx, dy };
}

test('actual producer point maxima and gradient slots are descriptor27/28/29, not proof from schema admission', () => {
  const { packet } = fixture(), d = packet[15], facts = payloadFacts(packet);
  assert.equal(packet[d + 26], facts.min); assert.equal(packet[d + 27], facts.max);
  assert.equal(packet[d + 28], Math.fround(facts.dx)); assert.equal(packet[d + 29], Math.fround(facts.dy));
  assert.doesNotThrow(() => assertSinglePointReliefPacket(packet));
  for (const slot of [27, 28]) {
    const forged = packet.slice(); forged[d + slot] = 0;
    assert.doesNotThrow(() => assertSinglePointReliefPacket(forged), 'existing admission intentionally is not an extrema proof');
    assert.doesNotThrow(() => assertPointPairReliefPacket(forged), 'v3 pair admission delegates the same schema assertion');
    assert.ok(slot === 27 ? forged[d + slot] < facts.max : forged[d + slot] < facts.dx);
  }
  const north = fixture((x, y) => y * 10).packet, nd = north[15]; north[nd + 29] = 0;
  assert.ok(payloadFacts(north).dy > north[nd + 29]);
  assert.doesNotThrow(() => assertSinglePointReliefPacket(north));
});

test('forged low point maximum admits bootstrap despite an ideal outward ray crossing the real point surface', () => {
  const { packet, field } = fixture(), d = packet[15]; packet[d + 27] = 0;
  assert.doesNotThrow(() => assertSinglePointReliefPacket(packet));
  const origin = [0, 0, 10], direction = [Math.sqrt(1 - .7 ** 2), 0, .7], frame = packet.slice(d + 4, d + 36);
  function component(t) {
    const p = origin.map((v, i) => v + t * direction[i]);
    const [x, y] = pointFieldFrameCoordinate(frame, p);
    const point = field.sample(field.center[1] + (y - 4) * field.step[1],
      field.center[0] + (x - 4) * field.step[0]);
    assert.equal(point.weight, 1, 'both witnesses remain in the pure point core');
    const altitude = Math.hypot(p[0], p[1], R + p[2]) - R;
    return { altitude, field: altitude - point.height };
  }
  const first = component(0), later = component(30);
  assert.ok(first.altitude > packet[d + 27] + 2, 'shader max-height bootstrap predicate accepts forged maximum');
  assert.ok(first.field > 1 && later.field < 0, 'real component has a positive-negative bracket');
  assert.equal(packet[d + 3], 1.000100016593933, 'parent is the flat produced overview');
  const outward = .7 - .0001, slope = Math.sqrt(packet[d + 3] ** 2 - 1) * 1.001;
  assert.ok(outward - slope * Math.sqrt(1 - outward ** 2) > .002);
});

test('producer rounds neighbor maxima to nearest f32: prepare validation must account for this rather than demand outward rounding', () => {
  const { packet } = fixture(x => x % 2 ? 1 : -(2 ** -25)), d = packet[15], facts = payloadFacts(packet);
  assert.equal(packet[d + 28], Math.fround(facts.dx));
  assert.ok(packet[d + 28] < facts.dx, 'trusted producer metadata can round slightly below the ideal node difference');
  assert.doesNotThrow(() => assertSinglePointReliefPacket(packet));
});

test('schema admission alone does not validate parent slope or producer geometric frame consistency', () => {
  const packet = fixture().packet, d = packet[15];
  for (const [slot, value] of [[d + 3, 1], [d + 4, 1e9], [d + 7, R / 2], [d + 20, 0], [d + 22, 1]]) {
    const forged = packet.slice(); forged[slot] = value;
    assert.doesNotThrow(() => assertSinglePointReliefPacket(forged), `finite but unproved frame slot ${slot}`);
  }
});
