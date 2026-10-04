import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoundaryEnergyNeighborhood as build } from
  '../engine/water/boundary-energy-neighborhood.mjs';

const pack = (points, Type = Float64Array) =>
  Type.from(points.flatMap(p => [p[0], p[1], p[2], p[3] ?? 1]));

const empty = new Float64Array();
const support0 = 0.024;

function mulberry(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6D2B79F5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Independent all-pairs closed-ball rows; not the production grid. */
function bruteRows(positions, countF, countB, support) {
  const n = countF + countB;
  const rows = [];
  for (let i = 0; i < n; i++) {
    const row = [];
    const ix = positions[i * 4], iy = positions[i * 4 + 1], iz = positions[i * 4 + 2];
    for (let j = 0; j < n; j++) {
      const d = Math.hypot(ix - positions[j * 4], iy - positions[j * 4 + 1],
        iz - positions[j * 4 + 2]);
      if (d <= support) row.push(j);
    }
    rows.push(row);
  }
  return rows;
}

function csrRows(result) {
  const n = result.countF + result.countB;
  const rows = [];
  for (let i = 0; i < n; i++)
    rows.push([...result.neighbors.subarray(result.offsets[i], result.offsets[i + 1])]);
  return rows;
}

function assertMatchesBrute(result, support = result.support) {
  const expected = bruteRows(result.positions, result.countF, result.countB, support);
  const actual = csrRows(result);
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert.deepEqual(actual[i], expected[i]);
    assert.ok(actual[i].includes(i));
    for (let k = 1; k < actual[i].length; k++)
      assert.ok(actual[i][k] > actual[i][k - 1]);
  }
  for (let i = 0; i < expected.length; i++) {
    for (const j of actual[i]) {
      assert.ok(actual[j].includes(i), `missing reverse ${j}->${i}`);
      const d = Math.hypot(
        result.positions[i * 4] - result.positions[j * 4],
        result.positions[i * 4 + 1] - result.positions[j * 4 + 1],
        result.positions[i * 4 + 2] - result.positions[j * 4 + 2]);
      assert.ok(d <= support);
    }
  }
}

test('empty phases produce a zero-length CSR with self-consistent offsets', () => {
  const r = build(empty, empty, { support: support0, countF: 0, countB: 0 });
  assert.equal(r.countF, 0);
  assert.equal(r.countB, 0);
  assert.equal(r.support, support0);
  assert.equal(r.visited, 0);
  assert.equal(r.positions.length, 0);
  assert.deepEqual([...r.offsets], [0]);
  assert.equal(r.neighbors.length, 0);
  assertMatchesBrute(r);
});

test('single-phase clouds keep self rows and ignore the idle buffer tail', () => {
  const F = pack([[0, 0, 0], [0.01, 0, 0], [1, 0, 0], [9, 9, 9]]);
  const onlyF = build(F, empty, { support: 0.02, countF: 3, countB: 0 });
  assert.equal(onlyF.countF, 3);
  assert.equal(onlyF.countB, 0);
  assertMatchesBrute(onlyF);
  const B = pack([[0, 0, 0], [support0, 0, 0]]);
  const onlyB = build(empty, B, { support: support0 });
  assert.equal(onlyB.countF, 0);
  assert.equal(onlyB.countB, 2);
  assertMatchesBrute(onlyB);
});

test('coincident distinct ids remain directed neighbors of each other and self', () => {
  const F = pack([[0.1, -0.2, 0.3], [0.1, -0.2, 0.3]]);
  const B = pack([[0.1, -0.2, 0.3]]);
  const r = build(F, B, { support: 1 });
  assertMatchesBrute(r);
  assert.deepEqual(csrRows(r), [[0, 1, 2], [0, 1, 2], [0, 1, 2]]);
});

test('closed exact support is included and a next ulp is excluded', () => {
  const h = 0.5;
  const F = pack([[0, 0, 0]]);
  const on = pack([[h, 0, 0]]);
  const included = build(F, on, { support: h });
  assert.deepEqual(csrRows(included)[0], [0, 1]);
  assert.equal(Math.hypot(h, 0, 0), h);
  const beyond = pack([[h + Number.EPSILON, 0, 0]]);
  const excluded = build(F, beyond, { support: h });
  assert.ok(Math.hypot(h + Number.EPSILON, 0, 0) > h);
  assert.deepEqual(csrRows(excluded)[0], [0]);
  assert.deepEqual(csrRows(excluded)[1], [1]);
});

test('negative cell borders stay on the 27-cell stencil with exact hypot membership', () => {
  const h = 1;
  const F = pack([[-1.5, -0.25, 0.75], [-0.5, -1.75, -0.1]]);
  const B = pack([[-2.4, 0.2, -0.8], [0.4, -0.9, -1.2]]);
  const r = build(F, B, { support: h });
  assertMatchesBrute(r);
  const face = build(pack([[-1e-15, 0, 0]]), pack([[-h, 0, 0]]), { support: h });
  assertMatchesBrute(face);
});

test('rounded support equality across two cells keeps both directed edges', () => {
  const F = pack([[-Number.MIN_VALUE, 0, 0]]), B = pack([[.1, 0, 0]]);
  assert.equal(Math.hypot(F[0] - B[0], 0, 0), .1);
  assertMatchesBrute(build(F, B, { support: .1 }));
});

test('f32 inputs copy into owned f64 positions used for membership', () => {
  const F = pack([[0.125, -0.25, 0.0625]], Float32Array);
  const B = pack([[0.125 + 0.25, -0.25, 0.0625]], Float32Array);
  const r = build(F, B, { support: 0.25, countF: 1, countB: 1 });
  assert.equal(r.positions.constructor, Float64Array);
  F[0] = 9;
  assert.equal(r.positions[0], 0.125);
  assertMatchesBrute(r, 0.25);
  r.positions[0] = 8;
  const again = build(pack([[0.125, -0.25, 0.0625]], Float32Array), B, { support: 0.25 });
  assert.equal(again.positions[0], 0.125);
  assertMatchesBrute(again, 0.25);
});

test('permutation remaps directed rows and does not alias caller buffers', () => {
  const F = pack([[0, 0, 0], [0.01, 0.002, 0], [0.03, -0.004, 0.008]]);
  const B = pack([[0.006, 0.001, -0.002], [-0.02, 0.01, 0.004]]);
  const base = build(F, B, { support: 0.04 });
  const permF = pack([[0.03, -0.004, 0.008], [0, 0, 0], [0.01, 0.002, 0]]);
  const permB = pack([[-0.02, 0.01, 0.004], [0.006, 0.001, -0.002]]);
  const perm = build(permF, permB, { support: 0.04 });
  const map = [1, 2, 0, 4, 3];
  const baseRows = csrRows(base);
  const permRows = csrRows(perm);
  for (let old = 0; old < 5; old++) {
    const expected = baseRows[old].map(j => map[j]).sort((a, b) => a - b);
    assert.deepEqual(permRows[map[old]], expected);
  }
  assert.notEqual(base.positions.buffer, F.buffer);
  assert.notEqual(base.neighbors.buffer, F.buffer);
  F[0] = 99;
  assert.equal(base.positions[0], 0);
  assertMatchesBrute(base);
  assertMatchesBrute(perm);
});

test('independent brute oracle matches random mixed clouds', () => {
  const rand = mulberry(20261004);
  for (let trial = 0; trial < 8; trial++) {
    const countF = 1 + (trial % 5);
    const countB = trial % 4;
    const F = new Float64Array(countF * 4);
    const B = new Float64Array(countB * 4);
    const span = 0.08;
    for (let i = 0; i < countF; i++) {
      F[i * 4] = (rand() - 0.5) * span;
      F[i * 4 + 1] = (rand() - 0.5) * span;
      F[i * 4 + 2] = (rand() - 0.5) * span;
      F[i * 4 + 3] = rand();
    }
    for (let i = 0; i < countB; i++) {
      B[i * 4] = (rand() - 0.5) * span;
      B[i * 4 + 1] = (rand() - 0.5) * span;
      B[i * 4 + 2] = (rand() - 0.5) * span;
      B[i * 4 + 3] = rand();
    }
    const r = build(F, B, { support: 0.03 + trial * 0.002 });
    assertMatchesBrute(r);
  }
});

test('adversarial large local frame keeps membership and rejects unsafe cells', () => {
  const h = 1;
  const F = pack([[4096, -4096, 0]]);
  const B = pack([[4096 - h, -4096, 0], [-4096, 4096, 1]]);
  const r = build(F, B, { support: h });
  assertMatchesBrute(r);
  assert.throws(() => build(pack([[4096, 0, 0]]), empty, { support: 1e-7 }), /grid index/);
  assert.throws(() => build(pack([[4096.5, 0, 0]]), empty, { support: h }), TypeError);
});

test('authored-scale 483F+51321B is spatial CSR, not a 512 all-pairs cap', () => {
  const countF = 483, countB = 51321, support = support0;
  const F = new Float64Array(countF * 4);
  const B = new Float64Array(countB * 4);
  const nx = 21;
  for (let i = 0; i < countF; i++) {
    F[i * 4] = (i % nx) * support;
    F[i * 4 + 1] = Math.floor(i / nx) * support;
    F[i * 4 + 2] = 0;
    F[i * 4 + 3] = 1;
  }
  const bx = 300;
  for (let i = 0; i < countB; i++) {
    B[i * 4] = (i % bx) * support;
    B[i * 4 + 1] = -0.5 * support;
    B[i * 4 + 2] = Math.floor(i / bx) * support;
    B[i * 4 + 3] = 1;
  }
  const r = build(F, B, { support });
  const n = countF + countB;
  assert.equal(n, 51804);
  assert.ok(n > 512);
  assert.equal(r.countF, countF);
  assert.equal(r.countB, countB);
  assert.equal(r.offsets.length, n + 1);
  assert.equal(r.offsets[n], r.neighbors.length);
  assert.ok(r.neighbors.length > n);
  assert.ok(r.visited >= r.neighbors.length);
  const rand = mulberry(7);
  for (let s = 0; s < 24; s++) {
    const i = s < 8 ? s : Math.floor(rand() * n);
    const start = r.offsets[i], end = r.offsets[i + 1];
    const row = [...r.neighbors.subarray(start, end)];
    assert.ok(row.includes(i));
    for (let k = 1; k < row.length; k++) assert.ok(row[k] > row[k - 1]);
    const expected = [];
    const ix = r.positions[i * 4], iy = r.positions[i * 4 + 1], iz = r.positions[i * 4 + 2];
    for (let j = 0; j < n; j++) {
      const d = Math.hypot(ix - r.positions[j * 4], iy - r.positions[j * 4 + 1],
        iz - r.positions[j * 4 + 2]);
      if (d <= support) expected.push(j);
    }
    assert.deepEqual(row, expected);
  }
});

test('budgets fail closed without truncation or a fixed neighbor cap', () => {
  const F = pack([[0, 0, 0], [0.01, 0, 0]]);
  const B = pack([[0.005, 0.004, 0]]);
  const full = build(F, B, { support: 0.02 });
  assert.equal(full.neighbors.length, 9);
  assert.throws(() => build(F, B, { support: 0.02, maxEdges: 8 }), /edge budget/);
  assert.throws(() => build(F, B, { support: 0.02, maxVisits: 8 }), /visit budget/);
  assert.throws(() => build(F, B, { support: 0.02, maxEdges: 16_000_001 }), /maxEdges/);
  assert.throws(() => build(F, B, { support: 0.02, maxVisits: 256_000_001 }), /maxVisits/);
  assert.throws(() => build(F, B, { support: 0.02, maxEdges: -1 }), /maxEdges/);
  assert.throws(() => build(F, B, { support: 0.02, maxVisits: 1.5 }), /maxVisits/);
  const isolated = build(pack([[0, 0, 0]]), pack([[4, 0, 0]]), { support: 0.5, maxEdges: 2, maxVisits: 2 });
  assert.equal(isolated.neighbors.length, 2);
});

test('malformed local input is rejected without a partial CSR', () => {
  const ok = pack([[0, 0, 0]]);
  assert.throws(() => build([0, 0, 0, 1], empty, { support: 1 }), TypeError);
  assert.throws(() => build(ok, empty, { support: 0 }), TypeError);
  assert.throws(() => build(ok, empty, { support: Infinity }), TypeError);
  assert.throws(() => build(pack([[NaN, 0, 0]]), empty, { support: 1 }), TypeError);
  assert.throws(() => build(ok, empty, { support: 1, countF: -1 }), /count/);
  assert.throws(() => build(new Float64Array((65536 + 1) * 4), empty, { support: 1 }), /count/);
  const bigF = new Float64Array(40000 * 4);
  const bigB = new Float64Array(30000 * 4);
  assert.throws(() => build(bigF, bigB, { support: 1 }), /combined count/);
});
