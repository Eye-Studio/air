import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief, fineReliefPlan, FINE_SIZE } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { composeReliefInterests } from '../engine/terrain/relief-interests.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';

const R = 6371000;
const overview = () => decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(100)));
function fixture(plan, amp = 1) {
  return plan.tiles.map(({ x, y }) => encodeReliefTile({
    x, y, northPole: 0, southPole: 0,
    values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, n) => {
      const gx = ((x * 300 + n % TILE_SIZE - 1) % 21600 + 21600) % 21600;
      const gy = y * 300 + Math.floor(n / TILE_SIZE) - 1;
      return 1500 * amp + Math.sin(gx / 23) * 400 * amp + Math.cos(gy / 17) * 300 * amp;
    }),
  }));
}
function fineAt(lat, lon, amp = 1, base = overview()) {
  const plan = fineReliefPlan(lat, lon);
  return createFineRelief(base, fixture(plan, amp), { ...plan, radius: R });
}

test('local trace field selection proves disjoint actor support across date wrap and poles', () => {
  const base = overview(), primary = fineAt(0, 179.5, 1, base), camera = fineAt(-32.6, -70, 1.2, base);
  const field = composeReliefInterests(base, primary, camera, { radius: R });
  const before = field.gpuPacket(R);
  const origin = (lat, lon) => {
    const a = lat * Math.PI / 180, b = lon * Math.PI / 180, r = R + 12000;
    return { x: r * Math.cos(a) * Math.sin(b), y: r * Math.sin(a), z: r * Math.cos(a) * Math.cos(b) };
  };
  assert.equal(field.traceFieldForBall(origin(-32.6, -70), 30000), camera);
  for (const [lat, lon] of [[0, 179.5], [0, -179.5], [0, 180], [5.5, 179.5]]) {
    assert.equal(field.traceFieldForBall(origin(lat, lon), 30000), field);
  }
  assert.equal(field.traceFieldForBall(origin(90, 0), 30000), camera,
    'a polar cap is separated by latitude, not an invalid longitude range');
  assert.equal(field.traceFieldForBall(origin(-32.6, -70), R * 2), field);
  for (const lat of [-32.7, -32.6, -32.5]) for (const lon of [-70.1, -70, -69.9]) {
    assert.equal(field.sampleHeight(lat, lon), camera.sampleHeight(lat, lon));
  }
  assert.deepEqual(field.gpuPacket(R), before, 'no shader packet or published field mutation');
});

test('camera composition retains actor point heights and wraps the complete v2 parent', () => {
  const base = overview(), actor = fineAt(46.5, 9.5, 1, base), camera = fineAt(-32.6, -70, 1.2, base);
  const bytes = new Uint8Array(9 * 9 * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < 81; i++) view.setFloat32(i * 4, 3000 + i, true);
  const field = createPointHeightField(bytes, { width: 9, height: 9, origin: [9.499, 46.501],
    step: [1 / 3600, -1 / 3600], grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 2 });
  const primary = createPointRelief(actor, field, { radius: R });
  const composed = composeReliefInterests(base, primary, camera, { radius: R });
  assert.equal(composed.pointField, field);
  assert.equal(composed.parentRelief.gpuPacket(R)[0], 2);
  const packet = composed.gpuPacket(R), d = packet[15];
  assert.equal(packet[0], 3); assert.equal(packet[d], 2);
  assert.equal(packet[d + 1], composed.parentRelief.gpuPacket(R)[15]);
  for (const lat of [46.5, 46.5004, 46.4994]) for (const lon of [9.5, 9.5004, 9.4994]) {
    assert.equal(composed.sampleHeight(lat, lon), primary.sampleHeight(lat, lon));
  }
  assert.equal(composed.sampleHeight(-32.6, -70), camera.sampleHeight(-32.6, -70));
  assert.equal(composeReliefInterests(base, primary, actor, { radius: R }), primary);
});

test('first camera-only point support is disjoint from the entire fallback actor rectangle', () => {
  const base = overview(), primary = fineAt(0, 179.5, 1, base);
  const before = primary.gpuPacket(R);
  const pointAt = (lat, lon) => {
    lon = ((lon + 180) % 360 + 360) % 360 - 180;
    const bytes = new Uint8Array(9 * 9 * 4), view = new DataView(bytes.buffer);
    for (let i = 0; i < 81; i++) view.setFloat32(i * 4, 3000, true);
    const field = createPointHeightField(bytes, { width: 9, height: 9,
      origin: [lon - 4 / 3600, lat + 4 / 3600], step: [1 / 3600, -1 / 3600],
      grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 2 });
    return createPointRelief(primary, field, { radius: R });
  };
  const west = primary.detail.x * 5 - 180, north = 90 - primary.detail.y * 5;
  for (const [lat, lon] of [[0, 179.5], [0, -179.5], [north, west],
    [north - 10, west + 10], [north - 5, west - .0005]]) {
    assert.equal(composeReliefInterests(base, primary, pointAt(lat, lon), { radius: R }), primary,
      'overlapping support, including seam/boundary crossings, is withheld');
  }
  const composed = composeReliefInterests(base, primary, pointAt(46.5, 9.5), { radius: R });
  assert.equal(composed.sampleHeight(46.5, 9.5), 3000);
  assert.equal(composed.gpuPacket(R)[0], 3);
  for (const east of [0, .1, 5, 9.9, 10]) for (const south of [0, .1, 5, 9.9, 10]) {
    assert.equal(composed.sampleHeight(north - south, west + east), primary.sampleHeight(north - south, west + east));
  }
  assert.deepEqual(primary.gpuPacket(R), before);
  assert.equal(composeReliefInterests(base, base, pointAt(46.5, 9.5), { radius: R }), base,
    'no declared protected coverage fails closed');
});

test('absent or matching detail returns primary unchanged; polar topology stays open', () => {
  const base = overview(), primary = fineAt(46.5, 9.5, 1, base);
  assert.equal(composeReliefInterests(base, primary, base, { radius: R }), primary);
  assert.equal(composeReliefInterests(base, primary, fineAt(46.5, 9.5, 1, base), { radius: R }), primary);
  assert.equal(composeReliefInterests(base, base, fineAt(0, 0, 1, base), { radius: R }), base);
});

test('primary rectangle including boundaries and date wrap stays exact; camera retained far', () => {
  const base = overview();
  const primary = fineAt(46.5, 9.5, 1, base), camera = fineAt(0, 179.5, 1.2, base);
  const composed = composeReliefInterests(base, primary, camera, { radius: R });
  const px = primary.detail.x, py = primary.detail.y;
  for (const [east, south] of [[0, 0], [0, 10], [10, 0], [10, 10], [5, 5], [1e-9, 5], [9.999, 5]]) {
    const lat = 90 - py * 5 - south, lon = px * 5 - 180 + east;
    assert.equal(composed.sampleHeight(lat, lon), primary.sampleHeight(lat, lon));
  }
  const datePrimary = fineAt(0, 179.5, 1, base), dateCamera = fineAt(46.5, 9.5, 1.2, base);
  const dated = composeReliefInterests(base, datePrimary, dateCamera, { radius: R });
  assert.equal(dated.sampleHeight(0, 179.5), datePrimary.sampleHeight(0, 179.5));
  assert.equal(dated.sampleHeight(0, -179.5), datePrimary.sampleHeight(0, -179.5));
  assert.ok(Math.abs(composed.sampleHeight(0, 179.5) - camera.sampleHeight(0, 179.5)) < 1e-6);
  assert.deepEqual({ ...composed.cameraDetail }, { ...camera.detail });
});

test('overlapping camera preserves primary exactly and blends across edge/corner moats, including date wrap', () => {
  const base = overview();
  for (const [label, lat, lon, eastward, northward] of [
    ['north-east', 46.5, 9.5, 1, 1],
    ['south-east', 46.5, 9.5, 1, -1],
    ['north-west', 46.5, 9.5, -1, 1],
    ['south-west', 46.5, 9.5, -1, -1],
    ['date east', 0, 179.5, 1, -1],
    ['date west', 0, -179.5, -1, 1],
  ]) {
    const primary = fineAt(lat, lon, 1, base);
    const west = primary.detail.x * 5 - 180, north = 90 - primary.detail.y * 5;
    const camera = fineAt(north - 5 + northward * 5, west + 5 + eastward * 5, 1.2, base);
    const composed = composeReliefInterests(base, primary, camera, { radius: R });
    assert.notEqual(primary.detail.x + 72 * primary.detail.y, camera.detail.x + 72 * camera.detail.y);

    // Exercise the whole protected rectangle, not just the fine-height interior.
    for (const east of [0, 1e-9, .25, 5, 9.75, 10 - 1e-9, 10]) {
      for (const south of [0, 1e-9, .25, 5, 9.75, 10 - 1e-9, 10]) {
        for (const turn of [-360, 0, 360]) {
          const sampleLat = north - south, sampleLon = west + east + turn;
          assert.equal(composed.sampleHeight(sampleLat, sampleLon), primary.sampleHeight(sampleLat, sampleLon),
            `${label}: primary exact at ${east}, ${south}, turn ${turn}`);
        }
      }
    }

    const cornerLon = west + (eastward > 0 ? 10 : 0);
    const cornerLat = north - (northward > 0 ? 0 : 10);
    const check = (sampleLat, sampleLon, distance, description) => {
      for (const turn of [-360, 0, 360]) {
        const longitude = sampleLon + turn;
        const primaryHeight = primary.sampleHeight(sampleLat, longitude);
        const cameraDelta = camera.sampleHeight(sampleLat, longitude) - base.sampleHeight(sampleLat, longitude);
        assert.ok(cameraDelta > 100, `${label}: active camera at ${description}`);
        const t = Math.min(1, distance / .5);
        const weight = t * t * (3 - 2 * t);
        const actual = composed.sampleHeight(sampleLat, longitude);
        assert.ok(Math.abs(actual - (primaryHeight + cameraDelta * weight)) < 1e-9,
          `${label}: ${description}, turn ${turn}`);
        if (distance === 0) assert.equal(actual, primaryHeight, `${label}: protected boundary`);
        else assert.ok(actual > primaryHeight, `${label}: nonzero moat contribution`);
      }
    };

    // Camera is centered on this primary corner: its contribution is nonzero
    // on both edges, inside the overlap, and throughout the exterior moat.
    check(cornerLat - northward * .25, cornerLon - eastward * .25, 0, 'inside overlap');
    for (const d of [0, 1 / 1024, .125, .25, .375, .5, .75]) {
      check(cornerLat - northward * 2.5, cornerLon + eastward * d, d, `longitude edge ${d}`);
      check(cornerLat + northward * d, cornerLon - eastward * 2.5, d, `latitude edge ${d}`);
    }
    for (const [dx, dy] of [[0, 0], [.125, .125], [.25, .25], [.375, .375], [.5, 0], [.75, .75]]) {
      check(cornerLat + northward * dy, cornerLon + eastward * dx,
        Math.hypot(dx, dy), `Euclidean corner ${dx}, ${dy}`);
    }
  }
});

test('GPU v2 header/lengths/bounds clone; rejects bad inputs', () => {
  const base = overview();
  const primary = fineAt(46.5, 9.5, 1, base), camera = fineAt(0, 179.5, 1.2, base);
  const composed = composeReliefInterests(base, primary, camera, { radius: R });
  const packet = composed.gpuPacket(R);
  const primaryPacket = primary.gpuPacket(R);
  const cameraPacket = camera.gpuPacket(R);
  const descriptorOffset = primaryPacket.length;
  assert.equal(packet[0], 2);
  assert.equal(packet[15], descriptorOffset);
  assert.equal(packet.length, descriptorOffset + 7 + FINE_SIZE ** 2);
  assert.deepEqual(Array.from(packet.slice(descriptorOffset, descriptorOffset + 7)),
    [descriptorOffset + 7, 602, camera.detail.x, camera.detail.y, .5, 10800, .5]);
  assert.deepEqual(Array.from(packet.subarray(descriptorOffset + 7)),
    Array.from(cameraPacket.subarray(cameraPacket[9])));
  assert.equal(packet[4], Math.min(primaryPacket[4], cameraPacket[4]));
  assert.equal(packet[5], Math.max(primaryPacket[5], cameraPacket[5]));
  assert.ok(packet[6] >= primaryPacket[6] && packet[6] <= 10000);
  for (let i = 1; i < 15; i++) {
    if (i === 4 || i === 5 || i === 6) continue;
    assert.equal(packet[i], primaryPacket[i]);
  }
  for (let i = 16; i < primaryPacket.length; i++) assert.equal(packet[i], primaryPacket[i]);
  packet[descriptorOffset + 7] = -9999;
  assert.notEqual(composed.gpuPacket(R)[descriptorOffset + 7], -9999);
  assert.throws(() => composed.gpuPacket(R + 1), /radius/);

  const alienBase = decodeGlobalRelief(encodeGlobalRelief(16, 8, new Float32Array(128).fill(120)));
  const alienCamera = fineAt(0, 179.5, 1.2, alienBase);
  assert.throws(() => composeReliefInterests(base, primary, alienCamera, { radius: R }), /coarse/);
  assert.throws(() => composeReliefInterests(base, primary, camera, { radius: 50 }), /radius/);
  const nestedPacket = composed.gpuPacket(R);
  const nested = Object.freeze({
    ...primary,
    sampleHeight: primary.sampleHeight,
    detail: primary.detail,
    gpuPacket: () => nestedPacket,
  });
  assert.throws(() => composeReliefInterests(base, nested, camera, { radius: R }), /nested|v2/);
  assert.throws(() => composeReliefInterests(base, primary, Object.freeze({
    ...camera,
    sampleHeight: camera.sampleHeight,
    detail: camera.detail,
    gpuPacket: () => nestedPacket,
  }), { radius: R }), /nested|v2/);
});
