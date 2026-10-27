import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera, POINT_RELIEF_DESCRIPTOR_FLOATS } from '../engine/terrain/point-relief.mjs';

const R = 6371000;
const RAD = Math.PI / 180;
const parent = () => decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));

test('dual point fields preserve all actor support, expose real camera heights and own two rebased frames', () => {
  const base = parent(), actorField = pointField({ width: 9, height: 9, step: [1 / 3600, -1 / 3600], value: () => 300 });
  const cameraField = pointField({ width: 129, height: 129,
    origin: [actorField.center[0] - 64 / 3600, actorField.center[1] + 64 / 3600],
    step: [1 / 3600, -1 / 3600], value: (x, y) => 500 + x + y });
  const actor = createPointRelief(base, actorField, { radius: R });
  const camera = createPointRelief(base, cameraField, { radius: R });
  const dual = composePointReliefCamera(actor, camera, { radius: R });
  for (let y = 0; y <= 8; y++) for (let x = 0; x <= 8; x++) {
    const lat = actorField.center[1] + (y - 4) / -3600, lon = actorField.center[0] + (x - 4) / 3600;
    assert.equal(dual.sampleHeight(lat, lon), actor.sampleHeight(lat, lon));
  }
  const lat = actorField.center[1], lon = actorField.center[0] + 35 / 3600;
  assert.ok(Math.abs(dual.sampleHeight(lat, lon) - cameraField.sample(lat, lon).height) < 1e-7);
  assert.equal(dual.sampleHeight(0, 0), base.sampleHeight(0, 0));
  const raw = dual.gpuPacket(R), d = raw[15], c = raw[d + 37];
  assert.equal(raw[0], 4); assert.equal(c, actor.gpuPacket(R).length);
  assert.equal(raw[c + 2], c + 40); assert.equal(raw[d + 38], 16);
  assert.ok(raw[6] >= raw[d + 39]); assert.equal(raw[d + 39], actor.gpuPacket(R)[6]);
  const frame = { bodyCenter: [1e12, -1e12, 1e12], renderOrigin: [1e12 + 100, -1e12 + 200, 1e12 - 300] };
  const frames = dual.pointFrames(frame), rebased = dual.gpuPacket(R, frame);
  assert.equal(frames.length, 64);
  assert.deepEqual(rebased.subarray(d + 4, d + 36), frames.subarray(0, 32));
  assert.deepEqual(rebased.subarray(c + 4, c + 36), frames.subarray(32));
  frames.fill(0); assert.notEqual(dual.pointFrames(frame)[3], 0);
  assert.throws(() => composePointReliefCamera(dual, camera, { radius: R }), /fields/);
  assert.throws(() => dual.gpuPacket(R + 1), /radius/);
});

function pointField({
  width = 9, height = 7, origin = [37.5, 55.8], step = [1 / 2400, -1 / 3600],
  blendCells = 2, value = (x, y) => 400 + 30 * x + 50 * y,
} = {}) {
  const bytes = new Uint8Array(width * height * 4);
  const view = new DataView(bytes.buffer);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    view.setFloat32(4 * (y * width + x), value(x, y), true);
  }
  const metadata = {
    width, height, origin, step, grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres',
  };
  return createPointHeightField(bytes, metadata, { blendCells });
}

function smooth(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

test('radial blend equals parent outside coverage, matches weight formula, and is continuous at edges', () => {
  const base = parent(), field = pointField();
  const relief = createPointRelief(base, field, { radius: R });
  const [cx, cy] = field.center;
  const outside = [[89, 25], [cy, cx + 2], [cy + 2, cx], [-80, 0]];
  for (const [lat, lon] of outside) {
    assert.equal(relief.sampleHeight(lat, lon), base.sampleHeight(lat, lon));
  }
  for (const [u, v] of [[0, 0], [8, 0], [0, 6], [8, 6], [4, 0], [0, 3], [4, 3], [2.25, 4.5]]) {
    const lat = cy + (v - (field.height - 1) / 2) * field.step[1];
    const lon = cx + (u - (field.width - 1) / 2) * field.step[0];
    const sample = field.sample(lat, lon);
    const original = base.sampleHeight(lat, lon);
    const expected = original + (sample.height - original) * sample.weight;
    assert.ok(Math.abs(relief.sampleHeight(lat, lon) - expected) < 1e-9);
    if (sample.weight === 0) assert.equal(relief.sampleHeight(lat, lon), original);
  }
  // Edge continuity: approach exterior along longitude with parent match at weight 0.
  const edgeLon = field.center[0] - ((field.width - 1) / 2) * field.step[0];
  const midLat = field.center[1];
  assert.equal(relief.sampleHeight(midLat, edgeLon), base.sampleHeight(midLat, edgeLon));
  assert.ok(Math.abs(relief.sampleHeight(midLat, edgeLon - 1e-6) - base.sampleHeight(midLat, edgeLon - 1e-6)) < 1e-9);
  const halfLon = edgeLon + field.step[0] * 0.5;
  const interior = field.sample(midLat, halfLon);
  assert.ok(interior && interior.weight > 0 && interior.weight < 1);
  const original = base.sampleHeight(midLat, halfLon);
  const blended = relief.sampleHeight(midLat, halfLon);
  assert.ok(Math.abs(blended - (original + (interior.height - original) * interior.weight)) < 1e-9);
  assert.ok(Math.abs(blended - original) > 1e-6);
  assert.ok(Math.abs(interior.weight - smooth(0.5 / field.blendCells)) < 1e-9);
});

test('v3 packet owns descriptor40/frame128/payload and rebases only the frame anchor', () => {
  const base = parent(), field = pointField({ width: 5, height: 5 });
  const relief = createPointRelief(base, field, { radius: R });
  const basePacket = base.gpuPacket(R);
  const packet = relief.gpuPacket(R);
  const descriptor = packet[15] | 0;
  const dataOffset = descriptor + POINT_RELIEF_DESCRIPTOR_FLOATS;
  assert.equal(packet[0], 3);
  assert.equal(packet[1], 1);
  assert.equal(descriptor, basePacket.length);
  assert.equal(POINT_RELIEF_DESCRIPTOR_FLOATS, 40);
  assert.equal(packet.length, dataOffset + field.width * field.height);
  assert.deepEqual(Array.from(packet.slice(descriptor, descriptor + 4)),
    [basePacket[0], basePacket[15], dataOffset, basePacket[6]]);
  assert.equal(packet[4], Math.min(basePacket[4], field.minimum));
  assert.equal(packet[5], Math.max(basePacket[5], field.maximum));
  assert.ok(packet[6] >= 1 && packet[6] <= 10000);
  assert.equal(packet[descriptor + 11], field.width);
  assert.equal(packet[descriptor + 15], field.height);
  assert.equal(packet[descriptor + 32], 1);
  assert.equal(packet[descriptor + 33], 3855);
  assert.ok(packet[descriptor + 36] > 0);
  assert.deepEqual(Array.from(packet.subarray(dataOffset)), Array.from(field.copySamples()));

  // Payload ownership: returned packet mutation must not poison the next publish.
  packet[dataOffset] = -9999;
  packet[descriptor + 4] = 12345;
  const again = relief.gpuPacket(R);
  assert.notEqual(again[dataOffset], -9999);
  assert.notEqual(again[descriptor + 4], 12345);
  assert.deepEqual(Array.from(again.subarray(dataOffset)), Array.from(field.copySamples()));

  const bodyCenter = [149597870700, -1e10, 3e10];
  const renderOrigin = bodyCenter.map((v, i) => v + [400, -900, 1200][i]);
  const rebased = relief.gpuPacket(R, { bodyCenter, renderOrigin });
  const expectedFrame = field.frame({ radius: R, bodyCenter, renderOrigin });
  assert.equal(expectedFrame.byteLength, 128);
  assert.deepEqual(Array.from(rebased.subarray(descriptor + 4, descriptor + 36)),
    Array.from(expectedFrame));
  // Non-anchor frame fields stay identical under origin rebasing.
  const zeroFrame = field.frame({ radius: R, bodyCenter: [0, 0, 0], renderOrigin: [0, 0, 0] });
  assert.deepEqual(Array.from(expectedFrame.subarray(3)), Array.from(zeroFrame.subarray(3)));
  assert.notDeepEqual(Array.from(expectedFrame.subarray(0, 3)), Array.from(zeroFrame.subarray(0, 3)));
  assert.deepEqual(Array.from(rebased.subarray(0, descriptor)), Array.from(again.subarray(0, descriptor)));
  assert.deepEqual(Array.from(rebased.subarray(dataOffset)), Array.from(again.subarray(dataOffset)));
  assert.equal(rebased[descriptor + 36], again[descriptor + 36]);
});

test('published bound exceeds finite-difference surface gradient including blend', () => {
  const base = parent(), field = pointField({ blendCells: 2 });
  const relief = createPointRelief(base, field, { radius: R });
  const bound = relief.gpuPacket(R)[6];
  const [cx, cy] = field.center;
  const halfU = (field.width - 1) / 2, halfV = (field.height - 1) / 2;
  const samples = [];
  for (const frac of [0, 0.01, 0.1, 0.25, 0.49, 0.5, 1, halfU, halfU + 0.25]) {
    for (const axis of ['lon', 'lat', 'diag']) {
      const u = axis === 'lat' ? 0 : Math.min(halfU, frac);
      const v = axis === 'lon' ? 0 : Math.min(halfV, frac);
      samples.push([cy + (v - 0) * field.step[1], cx + (u - 0) * field.step[0]]);
      samples.push([cy - v * field.step[1], cx - u * field.step[0]]);
    }
  }
  samples.push([cy, cx], [89, 0], [cy, cx + 1]);
  const step = 1e-5;
  for (const [phi, lambda] of samples) {
    const north = (relief.sampleHeight(phi + step, lambda) - relief.sampleHeight(phi - step, lambda))
      / (2 * step * RAD * R);
    const east = (relief.sampleHeight(phi, lambda + step) - relief.sampleHeight(phi, lambda - step))
      / (2 * step * RAD * R * Math.cos(phi * RAD));
    assert.ok(Math.hypot(1, north, east) <= bound,
      `gradient at ${phi},${lambda}: ${Math.hypot(1, north, east)} > ${bound}`);
  }
});

test('invalid parent, nested point relief, and radius contracts fail closed', () => {
  const base = parent(), field = pointField();
  const relief = createPointRelief(base, field, { radius: R });
  assert.throws(() => createPointRelief(null, field, { radius: R }));
  assert.throws(() => createPointRelief({ ...base, coverage: 'local' }, field, { radius: R }));
  assert.throws(() => createPointRelief({ ...base, verticalCrs: 0 }, field, { radius: R }));
  assert.throws(() => createPointRelief({ ...base, sampleHeight: undefined }, field, { radius: R }));
  assert.throws(() => createPointRelief(base, { ...field, verticalCrs: 0 }, { radius: R }));
  assert.throws(() => createPointRelief(base, field, { radius: 99999 }));
  assert.throws(() => createPointRelief(base, field, { radius: NaN }));
  assert.throws(() => createPointRelief(base, field, {}));
  // Nesting another v3 point relief parent must reject (parent packet version not 1/2).
  assert.throws(() => createPointRelief(relief, field, { radius: R }));
  assert.throws(() => relief.gpuPacket(R + 1));
  assert.throws(() => field.frame({ radius: 1000, bodyCenter: [0, 0, 0], renderOrigin: [0, 0, 0] }));
  assert.throws(() => field.frame({ radius: R, bodyCenter: [0, 0], renderOrigin: [0, 0, 0] }));
});
