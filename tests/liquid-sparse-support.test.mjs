import test from 'node:test';
import assert from 'node:assert/strict';
import { planLiquidSupportTiles } from '../engine/water/liquid-sparse-support.mjs';

const f32 = Math.fround;
const pack = (points) => new Float32Array(points.flatMap((p) => [...p, 1]));

function plan(points, options = {}) {
  const positions = pack(points);
  return planLiquidSupportTiles({
    positions,
    count: points.length,
    pitch: 0.008,
    supportRadius: 0.024,
    tileCells: 8,
    maxTiles: 65536,
    maxReferences: 1048576,
    ...options,
  });
}

function tileKey(coords, i) {
  return `${coords[i * 3]},${coords[i * 3 + 1]},${coords[i * 3 + 2]}`;
}

function denseNodeEstimate(points, pitch, supportRadius) {
  if (!points.length) return 0;
  const step = f32(pitch);
  const support = f32(supportRadius);
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[k] - support);
      max[k] = Math.max(max[k], p[k] + support);
    }
  }
  const sizes = [0, 1, 2].map((k) => {
    const lo = Math.floor(min[k] / step) - 1;
    const hi = Math.ceil(max[k] / step) + 1;
    return hi - lo + 1;
  });
  return sizes[0] * sizes[1] * sizes[2];
}

function lowerIndex(step, value) {
  let i = Math.floor(value / step);
  const coordinate = (index) => f32(step * index);
  while (coordinate(i) > value) i--;
  while (coordinate(i + 1) <= value) i++;
  return i;
}

function owningTiles(gx, tileCells) {
  const lo = Math.floor((gx - 1) / tileCells);
  const hi = Math.floor(gx / tileCells);
  const out = [];
  for (let t = lo; t <= hi; t++) out.push(t);
  return out;
}

test('distant separated droplets allocate far below dense AABB node count', () => {
  // Pour-like span (~2.55 x 0.09 x 2.03 m) with only two support islands.
  const points = [[0, 0, 0], [2.5544, 0.09443, 2.02746]];
  const pitch = 0.008;
  const supportRadius = 0.024;
  const result = plan(points, { pitch, supportRadius, tileCells: 8 });
  const sparseNodes = result.tileCount * result.nodesPerTile;
  const denseNodes = denseNodeEstimate(points, pitch, supportRadius);
  assert.ok(denseNodes > 1_000_000, `expected dense >1M, got ${denseNodes}`);
  assert.ok(sparseNodes < 50_000, `sparse nodes ${sparseNodes}`);
  assert.ok(result.tileCount >= 2);
  assert.equal(result.requiredTiles, result.tileCount);
  assert.equal(result.requiredReferences, result.referenceCount);
});

test('negative coordinates retain sorted tiles', () => {
  const pitch = 0.008;
  const supportRadius = 0.024;
  const tileCells = 8;
  const points = [[-0.1, -0.05, 0.03], [0.064, 0, 0]];
  const result = plan(points, { pitch, supportRadius, tileCells });
  assert.ok(result.tileCount > 0);
  for (let i = 1; i < result.tileCount; i++) {
    const a = result.tileCoords.slice((i - 1) * 3, i * 3);
    const b = result.tileCoords.slice(i * 3, (i + 1) * 3);
    assert.ok(a[2] < b[2] || (a[2] === b[2] && a[1] < b[1])
      || (a[2] === b[2] && a[1] === b[1] && a[0] < b[0]));
  }
  const boundary = f32(pitch * tileCells);
  assert.equal(boundary, f32(0.064));
  const keys = new Set();
  for (let i = 0; i < result.tileCount; i++) keys.add(tileKey(result.tileCoords, i));
  assert.ok(keys.has('0,0,0') || keys.has('-1,0,0') || keys.has('1,0,0'));
});

test('planning is deterministic under particle order permutation', () => {
  const points = [[0, 0, 0], [0.02, -0.01, 0.015], [-0.03, 0.002, -0.02]];
  const a = plan(points);
  const again = plan(points);
  assert.deepEqual(a.tileCoords, again.tileCoords);
  assert.deepEqual(a.offsets, again.offsets);
  assert.deepEqual(a.indices, again.indices);
  // Tile lattice is order-invariant; CSR indices follow the supplied order.
  const reversed = [...points].reverse();
  const b = plan(reversed);
  assert.deepEqual(a.tileCoords, b.tileCoords);
  assert.deepEqual(a.offsets, b.offsets);
  for (let i = 0; i < a.tileCount; i++) {
    const posA = [...a.indices.subarray(a.offsets[i], a.offsets[i + 1])]
      .map((idx) => points[idx].join(','));
    const posB = [...b.indices.subarray(b.offsets[i], b.offsets[i + 1])]
      .map((idx) => reversed[idx].join(','));
    assert.deepEqual(posA.sort(), posB.sort());
  }
  const withDupes = plan([...points].reverse().concat(points));
  assert.deepEqual(a.tileCoords, withDupes.tileCoords);
});

test('every supported sampled lattice node has a tile and particle CSR reference', () => {
  const pitch = 0.008;
  const supportRadius = 0.016;
  const tileCells = 8;
  const points = [[0, 0, 0], [0.015999999, -0.016000002, 0.032], [-0.04, 0.01, -0.02]];
  const positions = pack(points);
  const result = plan(points, { pitch, supportRadius, tileCells });
  const step = result.pitch;
  const support = result.supportRadius;
  const tileLookup = new Map();
  for (let i = 0; i < result.tileCount; i++) {
    tileLookup.set(tileKey(result.tileCoords, i), i);
  }

  for (let p = 0; p < points.length; p++) {
    const base = p * 4;
    const minG = [0, 0, 0];
    const maxG = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      minG[k] = lowerIndex(step, positions[base + k] - support);
      maxG[k] = lowerIndex(step, positions[base + k] + support);
    }
    const axisWork = (maxG[0] - minG[0] + 1) * (maxG[1] - minG[1] + 1) * (maxG[2] - minG[2] + 1);
    assert.ok(Number.isSafeInteger(axisWork) && axisWork < 100000);
    for (let gz = minG[2]; gz <= maxG[2]; gz++) {
      for (let gy = minG[1]; gy <= maxG[1]; gy++) {
        for (let gx = minG[0]; gx <= maxG[0]; gx++) {
          const coord = [gx, gy, gz].map((i) => f32(step * i));
          const inside = coord.every((v, k) => v >= positions[base + k] - support
            && v <= positions[base + k] + support);
          if (!inside) continue;
          const ownersX = owningTiles(gx, tileCells);
          const ownersY = owningTiles(gy, tileCells);
          const ownersZ = owningTiles(gz, tileCells);
          let covered = false;
          for (const tx of ownersX) {
            for (const ty of ownersY) {
              for (const tz of ownersZ) {
                const idx = tileLookup.get(`${tx},${ty},${tz}`);
                assert.notEqual(idx, undefined, `missing owner ${tx},${ty},${tz}`);
                const begin = result.offsets[idx];
                const end = result.offsets[idx + 1];
                let ownerCovered = false;
                for (let r = begin; r < end; r++) {
                  if (result.indices[r] === p) {
                    covered = true;
                    ownerCovered = true;
                  }
                }
                assert.ok(ownerCovered, `missing reference ${p} in owner ${tx},${ty},${tz}`);
              }
            }
          }
          assert.ok(covered, `node ${gx},${gy},${gz} @ ${coord} uncovered for particle ${p}`);
        }
      }
    }
  }
});

test('capacity and invalid parameters reject without truncating or coarsening', () => {
  assert.equal(plan([], { maxTiles: 0, maxReferences: 0 }).tileCount, 0);
  assert.throws(() => plan([[0, 0, 0]], { maxTiles: 0 }), /tile capacity/);
  assert.throws(() => plan([[0, 0, 0]], { maxReferences: 0 }), /reference capacity/);
  assert.throws(() => plan([[0, 0, 0]], { maxTiles: 1, supportRadius: 0.2 }), /tile capacity/);
  assert.throws(() => plan([[4096, 0, 0]]), /rebased/);
  assert.throws(() => plan([[0, 0, 0]], { pitch: 1e-12 }), /integer lattice/);
  assert.throws(() => plan([[0, 0, 0]], { pitch: NaN }), RangeError);
  assert.throws(() => plan([[0, 0, 0]], { supportRadius: 0 }), RangeError);
  assert.throws(() => plan([[0, 0, 0]], { tileCells: 17 }), RangeError);
  assert.throws(() => planLiquidSupportTiles({
    positions: pack([[0, 0, 0]]), count: 1, pitch: 0.008, supportRadius: 0.024,
    maxTiles: 8, maxReferences: Infinity,
  }), RangeError);
  assert.throws(() => planLiquidSupportTiles({
    positions: new Float32Array([0, 0, NaN, 1]), count: 1, pitch: 0.008,
    supportRadius: 0.024, maxTiles: 8, maxReferences: 64,
  }), TypeError);
  assert.throws(() => planLiquidSupportTiles({
    positions: pack([[0, 0, 0]]), count: 2, pitch: 0.008, supportRadius: 0.024,
    maxTiles: 8, maxReferences: 64,
  }), TypeError);
  assert.throws(() => plan([[0, 0, 0]], { pitch: 4.5e37 }), /overflow/);
});

test('CSR offsets are bounded and particle indices stay inside count', () => {
  const result = plan([[0, 0, 0], [0.01, 0.01, 0.01], [0.05, -0.02, 0.03]]);
  assert.equal(result.offsets.length, result.tileCount + 1);
  assert.equal(result.offsets[0], 0);
  assert.equal(result.offsets[result.tileCount], result.referenceCount);
  assert.equal(result.indices.length, result.referenceCount);
  for (let i = 0; i < result.tileCount; i++) {
    assert.ok(result.offsets[i] <= result.offsets[i + 1]);
    for (let r = result.offsets[i]; r < result.offsets[i + 1]; r++) {
      assert.ok(result.indices[r] >= 0 && result.indices[r] < result.count);
      if (r > result.offsets[i]) assert.ok(result.indices[r] > result.indices[r - 1]);
    }
  }
});

test('exact dyadic faces, edges and corners require every positive and negative owner', () => {
  for (const sign of [-1, 1]) {
    const point = [sign * .125, sign * .125, sign * .125];
    const result = plan([point], { pitch: .015625, supportRadius: .0625 });
    const lookup = new Map(Array.from({length:result.tileCount}, (_, i) => [tileKey(result.tileCoords, i), i]));
    for (const node of [[8 * sign, 6 * sign, 6 * sign], [8 * sign, 8 * sign, 6 * sign], [8 * sign, 8 * sign, 8 * sign]]) {
      for (const x of owningTiles(node[0], 8)) for (const y of owningTiles(node[1], 8)) for (const z of owningTiles(node[2], 8)) {
        const i = lookup.get(`${x},${y},${z}`);
        assert.notEqual(i, undefined);
        assert.deepEqual([...result.indices.subarray(result.offsets[i], result.offsets[i + 1])], [0]);
      }
    }
  }
});

test('exact capacities succeed and one-short capacities reject', () => {
  const points = [[0, 0, 0], [.03, .02, -.01]];
  const required = plan(points);
  assert.equal(plan(points, {maxTiles:required.tileCount, maxReferences:required.referenceCount}).tileCount, required.tileCount);
  assert.throws(() => plan(points, {maxTiles:required.tileCount - 1}), /tile capacity/);
  assert.throws(() => plan(points, {maxReferences:required.referenceCount - 1}), /reference capacity/);
});

test('every shared boundary copy retains all supported particle contributors', () => {
  // Dyadic metrics make both support faces exact tile-boundary counterexamples.
  const positions = pack([[.1875, .125, .125], [.0625, .125, .125], [0, 0, 0]]);
  const result = planLiquidSupportTiles({ positions, count: 3, pitch: .015625,
    supportRadius: .0625, tileCells: 8, maxTiles: 1000, maxReferences: 3000 });
  for (let t = 0; t < result.tileCount; t++) {
    const refs = new Set(result.indices.subarray(result.offsets[t], result.offsets[t + 1]));
    for (let z = 0; z <= 8; z++) for (let y = 0; y <= 8; y++) for (let x = 0; x <= 8; x++) {
      const node = [x, y, z].map((n, k) => f32(result.pitch * (result.tileCoords[t * 3 + k] * 8 + n)));
      for (let p = 0; p < 3; p++) {
        if (node.every((v, k) => Math.abs(v - positions[p * 4 + k]) <= result.supportRadius)) {
          assert.ok(refs.has(p), `tile ${t}, node ${node}, missing contributor ${p}`);
        }
      }
    }
  }
});

test('exact f32 support sums retain sub-f64 radius and local-envelope overflow', () => {
  const options={pitch:.125,supportRadius:2**-60};
  const result=plan([[1.125,1.125,1.125]],options);
  assert.equal(result.tileCount,8);
  assert.equal(result.referenceCount,8);
  assert.throws(()=>plan([[1.125,1.125,1.125]],{...options,maxReferences:1}),/reference capacity/);
  assert.throws(()=>plan([[4096,0,0]],options),/rebased/);
});

test('lattice range applies after correcting the rounded division estimate', () => {
  const options={pitch:.00020245999621693045,supportRadius:2**-60};
  assert.throws(()=>plan([[1698.35546875,0,0]],options),/integer lattice/);
  const result=plan([[1698.3553466796875,0,0]],options);
  assert.equal(result.tileCount,4);
});
