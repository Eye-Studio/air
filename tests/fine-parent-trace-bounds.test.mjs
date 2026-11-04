import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFineParentTraceBounds } from '../engine/terrain/fine-parent-trace-bounds.mjs';
import { FINE_SIZE, createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { FINE_PARENT_TRACE_DISTANCE_GUARD as GUARD } from '../engine/terrain/fine-parent-trace-contract.mjs';

function fixture(x = 71, y = 1) {
  const parent = new Float32Array(24);
  parent.set([1, 1, 4, 2, -1000, 2000, 1.01, 0, 0]);
  const packet = new Float32Array(parent.length + FINE_SIZE ** 2);
  packet.set(parent);
  packet.set([-12000, 10000, 100], 4);
  packet.set([parent.length, FINE_SIZE, x, y, .5, 10800, 0], 9);
  return { packet, parent };
}

// Independent geographic reference, via colatitude rather than producer basis.
function root(latitude, longitude, radius, height) {
  const theta = (90 - latitude) * Math.PI / 180, phi = longitude * Math.PI / 180;
  return [(radius + height) * Math.sin(theta) * Math.sin(phi),
    (radius + height) * Math.cos(theta), (radius + height) * Math.sin(theta) * Math.cos(phi)];
}
const distance = (a, b) => Math.hypot(...a.map((value, i) => value - b[i]));
// F64 reference to the nonnegative distance lower bound outside a closed ball.
function lowerDistance(point, center, supportRadius) {
  return Math.max(0, distance(point, center) - supportRadius);
}
const bytes = array => new Uint8Array(array.buffer, array.byteOffset, array.byteLength);

test('v2 plane coefficients cover every longitude address; latitude rounding is outward for both signs', () => {
  for (let x = 0; x < 72; x++) {
    const { packet, parent } = fixture(x, 17);
    const tail = appendFineParentTraceBounds(packet, parent, { radius: 6371000.3 }).slice(packet.length);
    const west = (x * 5 - 180) * Math.PI / 180, east = (x * 5 - 170) * Math.PI / 180;
    assert.deepEqual(Array.from(tail.slice(8, 12)),
      [Math.cos(west), -Math.sin(west), -Math.cos(east), Math.sin(east)].map(Math.fround));
  }
  let negativeDownCorrections = 0, negativeUpCorrections = 0;
  for (let y = 1; y <= 33; y++) {
    const { packet, parent } = fixture(71, y);
    const tail = appendFineParentTraceBounds(packet, parent, { radius: 6371000.3 }).slice(packet.length);
    for (const [slot, latitude, upward] of [[12, 80 - y * 5, false], [13, 90 - y * 5, true]]) {
      const exact = Math.sin(latitude * Math.PI / 180), stored = tail[slot];
      assert.ok(upward ? stored >= exact : stored <= exact, `${latitude}/${upward}`);
      if (exact === 0) {
        assert.equal(stored, 0);
        continue;
      }
      // The adjacent F32 toward the interior must no longer enclose the bound.
      const adjacent = new Float32Array([stored]), bits = new Uint32Array(adjacent.buffer);
      bits[0] += ((stored > 0) === upward) ? -1 : 1;
      assert.ok(upward ? adjacent[0] < exact : adjacent[0] > exact);
      if (exact < 0 && stored !== Math.fround(exact)) {
        if (upward) negativeUpCorrections++; else negativeDownCorrections++;
      }
    }
  }
  assert.ok(negativeDownCorrections > 0);
  assert.ok(negativeUpCorrections > 0);
});

// Exact F64 distance to a positive radial ray, independent of halfspace/cone bounds.
function distanceToRay(point, unit) {
  const projection = Math.max(0, point.reduce((sum, value, i) => sum + value * unit[i], 0));
  return distance(point, unit.map(value => value * projection));
}

test('independent plane and half-radius latitude lower distances, seams/poles/near-boundary switches', () => {
  let witnesses = 0, usefulInsideSphere = 0;
  for (const radius of [100000.003, 6371000.3, 1e12 + 10000]) {
    for (const x of [0, 17, 35, 70, 71]) for (const y of [1, 16, 17, 18, 33]) {
      const { packet, parent } = fixture(x, y);
      const tail = appendFineParentTraceBounds(packet, parent, { radius }).slice(packet.length);
      const center = Array.from(tail.slice(4, 7));
      const south = 80 - y * 5, north = south + 10, west = x * 5 - 180;
      const supportDirections = [];
      for (const t of [0, .01, .5, .99, 1]) for (const s of [0, .01, .5, .99, 1]) {
        const direction = root(south + t * 10, west + s * 10, 1, 0);
        supportDirections.push(direction);
        // Quantized planes may leak a few ulps at an exact edge; same guard covers them.
        const planeGap = Math.max(0, -tail[8] * direction[0] - tail[9] * direction[2],
          -tail[10] * direction[0] - tail[11] * direction[2]);
        assert.ok(planeGap < GUARD);
        assert.ok(direction[1] >= tail[12] - 4e-15 && direction[1] <= tail[13] + 4e-15);
      }
      for (const latitude of [-90, -89.999, south - 1, south - 1e-5, south, south + 5,
        north, north + 1e-5, north + 1, 89.999, 90]) {
        if (Math.abs(latitude) > 90) continue;
        for (const longitude of [west - 180, west - 1, west - 1e-5, west, west + 5,
          west + 10, west + 10.00001, west + 11, west + 180]) {
          for (const factor of [.8, 1, 2]) {
            const point = root(latitude, longitude, radius * factor, 0);
            const r = Math.hypot(...point);
            const plane = Math.max(0, -tail[8] * point[0] - tail[9] * point[2],
              -tail[10] * point[0] - tail[11] * point[2]);
            const cone = .5 * r * Math.max(0, tail[12] - point[1] / r, point[1] / r - tail[13]);
            const guard = (r + Math.hypot(...center) + tail[3]) * GUARD + 8;
            const angularLower = Math.max(0, plane, cone) - guard;
            const sphereLower = lowerDistance(point, center, tail[3]);
            const combined = Math.max(0, sphereLower, plane, cone) - guard;
            if (sphereLower === 0 && angularLower > 1) usefulInsideSphere++;
            for (const unit of supportDirections) {
              const reference = distanceToRay(point, unit), tolerance = r * 4e-15;
              assert.ok(plane - guard <= reference + tolerance);
              assert.ok(cone - guard <= reference + tolerance);
              for (const height of [-12000, 10000]) {
                const surface = unit.map(value => value * (radius + height));
                assert.ok(combined <= distance(point, surface) + tolerance);
              }
              witnesses++;
            }
          }
        }
      }
    }
  }
  assert.ok(witnesses > 500000);
  assert.ok(usefulInsideSphere > 0, 'angular bounds must classify points the loose sphere cannot');
});

test('v3 changes exactly header15 in the old prefix; reserved zeros, subarray and defensive copies', () => {
  const { packet, parent } = fixture();
  const storage = new Float32Array(packet.length + 4);
  storage.set(packet, 2);
  const view = storage.subarray(2, 2 + packet.length);
  const bits = new Uint32Array(view.buffer, view.byteOffset, view.length);
  bits[30] = 0x80000000;
  bits[31] = 0x7fc01234; // Do not canonicalize payload bits while copying.
  const before = bytes(view).slice(), parentBefore = bytes(parent).slice();
  const result = appendFineParentTraceBounds(view, parent, { radius: 6371000.3 });
  assert.equal(result.length, view.length + 16);
  assert.equal(result[15], view.length);
  assert.equal(view[15], 0);
  assert.deepEqual(bytes(result).subarray(0, 15 * 4), before.subarray(0, 15 * 4));
  assert.deepEqual(bytes(result).subarray(16 * 4, view.byteLength), before.subarray(16 * 4));
  const oldWords = new Uint32Array(view.buffer, view.byteOffset, view.length);
  const newWords = new Uint32Array(result.buffer, 0, view.length);
  assert.deepEqual(Array.from(oldWords.keys()).filter(i => oldWords[i] !== newWords[i]), [15]);
  assert.deepEqual(Array.from(result.slice(view.length, view.length + 2)), [8388607, 3]);
  assert.deepEqual(Array.from(result.slice(-2)), [0, 0]);
  assert.deepEqual(bytes(view), before);
  assert.deepEqual(bytes(parent), parentBefore);
  result[24] = 987;
  assert.notEqual(view[24], 987);
  view[25] = 765;
  assert.notEqual(result[25], 765);
});

test('independent full-support grids: dateline, polar-adjacent windows and radius quantization 1e5..1e12', () => {
  let witnesses = 0;
  for (const radius of [1e5, 100000.003, 6371000.3, 1e8 + 7, 1e10 + 513, 1e12 + 10000]) {
    for (const x of [0, 1, 35, 70, 71]) for (const y of [1, 2, 16, 32, 33]) {
      const { packet, parent } = fixture(x, y);
      const tail = appendFineParentTraceBounds(packet, parent, { radius }).slice(packet.length);
      const center = Array.from(tail.slice(4, 7)), support = tail[3];
      const idealCenter = root(85 - y * 5, x * 5 - 175, radius, 0);
      const required = radius * Math.PI / 18 + 12000 + distance(center, idealCenter);
      assert.ok(support >= required + Math.max(1, radius, required) * GUARD);
      const previousSupport = new Float32Array([support]);
      new Uint32Array(previousSupport.buffer)[0]--;
      assert.ok(previousSupport[0] < required + Math.max(1, radius, required) * GUARD);
      const tolerance = radius * 4e-15;
      for (let row = 0; row <= 20; row++) for (let column = 0; column <= 20; column++) {
        for (const height of [-12000, -1000, 2000, 10000]) {
          const lat = 90 - y * 5 - row / 2, lon = x * 5 - 180 + column / 2;
          for (const radial of [radius, Math.fround(radius)]) {
            const point = root(lat, lon, radial, height);
            assert.ok(distance(point, center) <= support + tolerance, `${radius}/${x}/${y}/${row}/${column}`);
            witnesses++;
          }
        }
      }
      const radialMinimum = Math.min(radius + packet[4], Math.fround(radius) + packet[4]);
      assert.ok(tail[7] <= radialMinimum);
      const nextMinimum = new Float32Array([tail[7]]);
      new Uint32Array(nextMinimum.buffer)[0]++;
      assert.ok(nextMinimum[0] > radialMinimum);
    }
  }
  assert.equal(witnesses, 529200);
});

test('F64 distance lower bound across sphere entry/exit and near support transitions', () => {
  for (const radius of [1e5, 6371000.3, 1e12 + 10000]) {
    const { packet, parent } = fixture(71, 33);
    const tail = appendFineParentTraceBounds(packet, parent, { radius }).slice(packet.length);
    const center = Array.from(tail.slice(4, 7)), support = tail[3];
    const surfaceRoots = [];
    for (const lat of [-75, -80, -85]) for (const lon of [175, 180, 185]) {
      for (const height of [-12000, 10000]) surfaceRoots.push(root(lat, lon, radius, height));
    }
    for (const direction of [[1, 0, 0], [0, 1, 0], [0, 0, -1], [1, 2, 3]]) {
      const length = Math.hypot(...direction);
      for (const factor of [0, .99, 1 - 1e-7, 1, 1 + 1e-7, 1.01, 2, 10]) {
        const point = center.map((c, i) => c + direction[i] / length * support * factor);
        const lower = lowerDistance(point, center, support);
        if (factor < .99) assert.equal(lower, 0);
        for (const surface of surfaceRoots) assert.ok(lower <= distance(point, surface) + radius * 4e-15);
      }
    }
    for (const latitude of [-90, 90]) {
      const pole = root(latitude, 180, radius, 0);
      for (const surface of surfaceRoots) {
        assert.ok(lowerDistance(pole, center, support) <= distance(pole, surface) + radius * 4e-15);
      }
    }
  }
});

test('parent tangent rescaling retains 1.0002 and rounds upward; never clamps to fineL', () => {
  for (const radius of [100000.003, 6371000.3, 1e12 + 10000]) {
    const { packet, parent } = fixture();
    const tail = appendFineParentTraceBounds(packet, parent, { radius }).slice(packet.length);
    const expected = Math.sqrt(1 + (parent[6] ** 2 - 1) * ((radius + parent[4]) / tail[7]) ** 2) * 1.0002;
    assert.ok(tail[2] >= expected);
    assert.ok(tail[2] - expected <= expected * 2 ** -23);
    packet[6] = tail[2];
    assert.doesNotThrow(() => appendFineParentTraceBounds(packet, parent, { radius }));
    new Uint32Array(packet.buffer)[6]--;
    assert.throws(() => appendFineParentTraceBounds(packet, parent, { radius }), /exceeds/);
  }
});

test('actual canonical producer packets accepted without altering defaults', () => {
  const radius = 6371000.3, x = 71, y = 1;
  const base = decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8)));
  const tiles = [0, 1, 2, 3].map(i => encodeReliefTile({
    x: (x + i % 2) % 72, y: y + Math.floor(i / 2), northPole: 0, southPole: 0,
    values: new Float32Array(TILE_SIZE ** 2).fill(500),
  }));
  const fine = createFineRelief(base, tiles, { x, y, radius });
  const original = fine.gpuPacket(radius), parent = base.gpuPacket(radius);
  const extended = appendFineParentTraceBounds(original, parent, { radius });
  assert.equal(extended.length, original.length + 16);
  assert.equal(extended[15], original.length);
  assert.equal(original[15], 0);
  assert.deepEqual(fine.gpuPacket(radius), original);
  assert.deepEqual(base.gpuPacket(radius), parent);
});

test('legacy header zero does not authorize a stale valid trailer; header pointer rejects double append', () => {
  const { packet, parent } = fixture();
  const extended = appendFineParentTraceBounds(packet, parent, { radius: 6371000.3 });
  const allocation = extended.slice();
  // Model a shorter legacy upload into storage still containing a valid trailer.
  allocation.set(packet);
  const computedEnd = allocation[9] + allocation[10] ** 2;
  assert.equal(computedEnd, packet.length);
  assert.deepEqual(allocation.slice(computedEnd), extended.slice(computedEnd));
  assert.equal(extended[15], computedEnd);
  assert.notEqual(allocation[15], computedEnd);
  assert.equal(allocation[15], 0);
  // Even trimming the trailer cannot turn an authorized header into canonical input.
  assert.throws(() => appendFineParentTraceBounds(extended.subarray(0, packet.length), parent,
    { radius: 6371000.3 }), /single-v1/);
});

test('malformed/unsupported inputs reject for canonical-path fallback', () => {
  const radius = 6371000;
  for (const which of ['packet', 'parent']) {
    const mutations = which === 'packet'
      ? [[0, 0], [1, 2], [2, 8], [3, 3], [4, -12001], [4, 1], [5, 10001], [5, 1000],
        [6, 0], [6, 10001], [7, 30000], [8, NaN], [9, 25], [10, 601], [11, -1],
        [11, 72], [11, .5], [12, 0], [12, 34], [12, 1.5], [13, 1], [14, 1080], [15, 1]]
      : [[0, 2], [1, 2], [2, 3], [3, 2161], [4, -12001], [5, 10001], [6, Infinity],
        [7, NaN], ...Array.from({ length: 7 }, (_, i) => [9 + i, 1])];
    for (const [slot, value] of mutations) {
      const pair = fixture(); pair[which][slot] = value;
      assert.throws(() => appendFineParentTraceBounds(pair.packet, pair.parent, { radius }), RangeError);
    }
    for (const slot of [4, 5, 6]) for (const value of [NaN, Infinity, -Infinity]) {
      const pair = fixture(); pair[which][slot] = value;
      assert.throws(() => appendFineParentTraceBounds(pair.packet, pair.parent, { radius }), RangeError);
    }
    for (const replacement of [null, [], new Float64Array(24), new Float32Array(15), new Float32Array(25)]) {
      const pair = fixture(); pair[which] = replacement;
      assert.throws(() => appendFineParentTraceBounds(pair.packet, pair.parent, { radius }), RangeError);
    }
  }
  const { packet, parent } = fixture();
  for (const invalid of [undefined, NaN, Infinity, -1, 99999, 1e40, '6371000']) {
    assert.throws(() => appendFineParentTraceBounds(packet, parent, { radius: invalid }), RangeError);
  }
  assert.throws(() => appendFineParentTraceBounds(packet, parent), RangeError);
  const once = appendFineParentTraceBounds(packet, parent, { radius });
  assert.throws(() => appendFineParentTraceBounds(once, parent, { radius }), RangeError);
});
