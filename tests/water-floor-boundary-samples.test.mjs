import test from 'node:test';
import assert from 'node:assert/strict';
import { stageFloorBoundarySamples as stage } from '../engine/water/floor-boundary-samples.mjs';

const s0 = Math.fround(0.008);
const h0 = 3 * s0;
const floor0 = { floorY: 0, spacing: 0.008, anchorXZ: [0, 0] };

const pack = (points, Type = Float64Array) =>
  Type.from(points.flatMap(p => [p[0], p[1], p[2], p[3] ?? 1]));

const keyOf = (ix, iy, iz) => `${ix},${iy},${iz}`;

function sampleCenter(ix, iy, iz, spacing, floorY, ax, az) {
  return [ax + (ix + 0.5) * spacing, floorY - (iy + 0.5) * spacing, az + (iz + 0.5) * spacing];
}

function closedBall(dx, dy, dz, radius) {
  // Independent squared comparison; fixtures below avoid the uncertainty shell.
  return dx * dx + dy * dy + dz * dz <= radius * radius;
}

/** Independent union AABB over a padded fixed lattice; not the production scan. */
function bruteOracle(positions, options) {
  const count = options.count ?? positions.length / 4;
  const spacing = Math.fround(options.spacing);
  const support = 3 * spacing, radius = 2 * support;
  const [ax, az] = options.anchorXZ ?? [0, 0], floorY = options.floorY;
  const fluids = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const p = [positions[i * 4], positions[i * 4 + 1], positions[i * 4 + 2]];
    fluids.push(p);
    minX = Math.min(minX, p[0] - radius); maxX = Math.max(maxX, p[0] + radius);
    minY = Math.min(minY, p[1] - radius); maxY = Math.max(maxY, p[1] + radius);
    minZ = Math.min(minZ, p[2] - radius); maxZ = Math.max(maxZ, p[2] + radius);
  }
  if (!fluids.length) return [];
  const ix0 = Math.floor((minX - ax) / spacing - 0.5) - 4;
  const ix1 = Math.ceil((maxX - ax) / spacing - 0.5) + 4;
  const iz0 = Math.floor((minZ - az) / spacing - 0.5) - 4;
  const iz1 = Math.ceil((maxZ - az) / spacing - 0.5) + 4;
  const iy0 = Math.max(0, Math.floor((floorY - maxY) / spacing - 0.5) - 4);
  const iy1 = Math.ceil((floorY - minY) / spacing - 0.5) + 4;
  const hits = [];
  for (let ix = ix0; ix <= ix1; ix++) {
    for (let iy = iy0; iy <= iy1; iy++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const [x, y, z] = sampleCenter(ix, iy, iz, spacing, floorY, ax, az);
        if (fluids.some(f => closedBall(x - f[0], y - f[1], z - f[2], radius)))
          hits.push([ix, iy, iz]);
      }
    }
  }
  return hits.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
}

test('absent fluid and fluid above the 2h slab yield an empty floor stencil', () => {
  const empty = stage(new Float64Array(), { ...floor0, count: 0 });
  assert.equal(empty.count, 0);
  assert.equal(empty.positions.length, 0);
  assert.equal(empty.index.length, 0);
  assert.equal(empty.visited, 0);
  assert.equal(empty.spacing, s0);
  assert.equal(empty.support, h0);
  assert.equal(empty.volume, s0 ** 3);
  const high = pack([[0, floor0.floorY + 2 * h0 + s0, 0]]);
  assert.equal(stage(high, floor0).count, 0);
});

test('fluid on the floor emits full voxels strictly inside y<=floorY', () => {
  const r = stage(pack([[0.01, 0, -0.02]]), floor0);
  assert.ok(r.count > 0);
  for (let i = 0; i < r.count; i++) {
    const y = r.positions[i * 4 + 1], iy = r.index[i * 3 + 1];
    assert.ok(iy >= 0);
    assert.ok(y <= floor0.floorY - 0.5 * s0);
    assert.ok(y <= floor0.floorY);
    assert.equal(r.positions[i * 4 + 3], 1);
  }
  assert.equal(r.volume, s0 ** 3);
});

test('permutation and duplicate fluids keep lexicographic lattice identity', () => {
  const a = pack([[0, 0, 0], [0.01, 0.002, -0.004], [-0.006, 0.001, 0.008]]);
  const perm = pack([[-0.006, 0.001, 0.008], [0, 0, 0], [0.01, 0.002, -0.004]]);
  const dup = pack([[0, 0, 0], [0, 0, 0], [0.01, 0.002, -0.004], [-0.006, 0.001, 0.008]]);
  const base = stage(a, floor0);
  for (const other of [stage(perm, floor0), stage(dup, floor0)]) {
    assert.deepEqual(other.index, base.index);
    assert.deepEqual(other.positions, base.positions);
  }
  a[0] = 9;
  assert.notEqual(base.positions[0], 9);
});

test('independent padded lattice oracle matches production indices', () => {
  const f32 = pack([[0.003, -0.001, 0.002], [-0.02, 0.004, 0.01]], Float32Array);
  const r = stage(f32, { ...floor0, count: 2 });
  const expected = bruteOracle(f32, floor0);
  assert.equal(r.count, expected.length);
  expected.forEach((triple, i) => {
    assert.deepEqual([...r.index.subarray(i * 3, i * 3 + 3)], triple);
  });
});

test('closed 2h boundary includes equality and rejects the next lattice step', () => {
  const ax = 0, az = 0, floorY = 0;
  const [sx, sy, sz] = sampleCenter(0, 0, 0, s0, floorY, ax, az);
  const on = pack([[sx + 2 * h0, sy, sz]]);
  const keys = new Set();
  const included = stage(on, floor0);
  for (let i = 0; i < included.count; i++)
    keys.add(keyOf(...included.index.subarray(i * 3, i * 3 + 3)));
  assert.ok(keys.has(keyOf(0, 0, 0)));
  const beyond = pack([[sx + 2 * h0 + s0, sy, sz]]);
  const outer = stage(beyond, floor0);
  const outerKeys = new Set();
  for (let i = 0; i < outer.count; i++)
    outerKeys.add(keyOf(...outer.index.subarray(i * 3, i * 3 + 3)));
  assert.ok(!outerKeys.has(keyOf(0, 0, 0)));
});

test('two-support halo contains every h-neighbor of every active B sample', () => {
  const r = stage(pack([[0.004, 0.001, -0.003], [0.02, 0, 0.01]]), floor0);
  const fluids = [[0.004, 0.001, -0.003], [0.02, 0, 0.01]];
  const resident = new Set();
  const active = [];
  for (let i = 0; i < r.count; i++) {
    const triple = [...r.index.subarray(i * 3, i * 3 + 3)];
    resident.add(keyOf(...triple));
    const p = sampleCenter(...triple, r.spacing, floor0.floorY, 0, 0);
    if (fluids.some(f => closedBall(p[0] - f[0], p[1] - f[1], p[2] - f[2], h0)))
      active.push(triple);
  }
  assert.ok(active.length > 0);
  for (const b of active) {
    const [bx, by, bz] = sampleCenter(...b, r.spacing, floor0.floorY, 0, 0);
    const ix0 = b[0] - 8, ix1 = b[0] + 8, iy1 = b[1] + 8, iz0 = b[2] - 8, iz1 = b[2] + 8;
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iy = 0; iy <= iy1; iy++) {
        for (let iz = iz0; iz <= iz1; iz++) {
          const p = sampleCenter(ix, iy, iz, r.spacing, floor0.floorY, 0, 0);
          if (!closedBall(p[0] - bx, p[1] - by, p[2] - bz, h0)) continue;
          assert.ok(resident.has(keyOf(ix, iy, iz)), `${ix},${iy},${iz} missing halo`);
        }
      }
    }
  }
});

test('rigid floor/anchor/fluid translation preserves lattice ids', () => {
  const src = pack([[0.007, 0.002, -0.005]]);
  const base = stage(src, { floorY: 0.1, spacing: s0, anchorXZ: [0.2, -0.4] });
  const dx = 1.25, dy = -0.5, dz = 0.75;
  const moved = pack([[0.007 + dx, 0.002 + dy, -0.005 + dz]]);
  const shifted = stage(moved, {
    floorY: 0.1 + dy, spacing: s0, anchorXZ: [0.2 + dx, -0.4 + dz],
  });
  assert.deepEqual(shifted.index, base.index);
  for (let i = 0; i < base.count; i++) {
    assert.equal(shifted.positions[i * 4] - base.positions[i * 4], dx);
    assert.equal(shifted.positions[i * 4 + 1] - base.positions[i * 4 + 1], dy);
    assert.equal(shifted.positions[i * 4 + 2] - base.positions[i * 4 + 2], dz);
  }
});

test('budgets fail closed and the sampler does not pretend 512 combined energy capacity', () => {
  const one = pack([[0, 0, 0]]);
  const full = stage(one, floor0);
  assert.ok(full.count > 1);
  assert.throws(() => stage(one, { ...floor0, maxSamples: 1 }), /sample budget/);
  assert.throws(() => stage(one, { ...floor0, maxVisits: 1 }), /visit budget/);
  assert.ok(full.count + 483 > 512, 'authored 483+floor cannot fit all-pairs 512');
  assert.ok(full.count > 512 - 483);
  assert.throws(() => stage(one, { ...floor0, maxVisits: 10_000_001 }), /maxVisits/);
  assert.throws(() => stage(one, { ...floor0, maxSamples: 65537 }), /maxSamples/);
});

test('malformed local input is rejected without a truncated stencil', () => {
  const ok = pack([[0, 0, 0]]);
  assert.throws(() => stage([0, 0, 0, 1], floor0), TypeError);
  assert.throws(() => stage(pack([[NaN, 0, 0]]), floor0), TypeError);
  assert.throws(() => stage(pack([[4096.5, 0, 0]]), floor0), TypeError);
  assert.throws(() => stage(new Float64Array(513 * 4), floor0), /count/);
  assert.throws(() => stage(ok, { ...floor0, count: -1 }), /count/);
  assert.throws(() => stage(ok, { ...floor0, spacing: 0 }), /spacing/);
  assert.throws(() => stage(ok, { ...floor0, spacing: Infinity }), TypeError);
  assert.throws(() => stage(ok, { floorY: NaN, spacing: s0 }), TypeError);
  assert.throws(() => stage(ok, { ...floor0, anchorXZ: [0] }), TypeError);
  assert.throws(() => stage(ok, { ...floor0, anchorXZ: [0, Infinity] }), TypeError);
  assert.throws(() => stage(ok, { ...floor0, maxVisits: 1.5 }), /maxVisits/);
  const near = pack([[4096, 0, 0]]);
  assert.throws(() => stage(near, { floorY: 0, spacing: 1, anchorXZ: [0, 0] }),
    /coordinate|index/);
});

test('microspacing keeps a relative halo and rejects unresolved large frames',()=>{
  const s=Math.fround(1e-9),r=stage(pack([[0,0,0]]),{floorY:0,spacing:s});
  for(let i=0;i<r.count;i++)assert.ok(Math.hypot(...r.positions.slice(i*4,i*4+3))<=6*s*(1+16*Number.EPSILON));
  assert.throws(()=>stage(pack([[4095,4095,4095]]),
    {floorY:4095,anchorXZ:[4095,4095],spacing:1e-14}),/precision/);
  assert.throws(()=>stage(new Float64Array(),{floorY:1e100,spacing:s0}),/local range/);
});

test('admission includes neighbors of returned centers near the f64 frame resolution', () => {
  const spacing = Math.fround(3.047000152189838e-11), origin = 4000;
  const center = sampleCenter(0, 0, 0, spacing, origin, origin, origin);
  const fluid = pack([[center[0] + 6 * spacing, center[1], center[2]]]);
  const radius = 6 * spacing;
  assert.ok(Math.hypot(center[0] - fluid[0], center[1] - fluid[1], center[2] - fluid[2]) < radius);
  const r = stage(fluid, { floorY: origin, anchorXZ: [origin, origin], spacing });
  const keys = new Set(Array.from({ length: r.count }, (_, i) => keyOf(...r.index.slice(i * 3, i * 3 + 3))));
  assert.ok(keys.has(keyOf(0, 0, 0)), 'returned-coordinate neighbor must not be omitted');
  const oracle = bruteOracle(fluid, { floorY: origin, anchorXZ: [origin, origin], spacing });
  for (const triple of oracle) assert.ok(keys.has(keyOf(...triple)), `missing returned neighbor ${triple}`);
  for (let i = 0; i < r.count; i++) {
    assert.ok(Math.hypot(r.positions[i * 4] - fluid[0], r.positions[i * 4 + 1] - fluid[1],
      r.positions[i * 4 + 2] - fluid[2]) <= radius * (1 + 8 * Number.EPSILON));
  }
});
