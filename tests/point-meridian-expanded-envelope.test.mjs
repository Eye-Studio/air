import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { boundExpandedPointMeridian as bound } from '../tools/point-meridian-expanded-envelope.mjs';
import { buildPointMeridianPolynomial } from '../tools/point-meridian-polynomial.mjs';
import { intervalAdd, intervalMul } from '../tools/composed-height-interval.mjs';

function frame() {
  const f = new Float32Array(32);
  f[3] = 1000; f[4] = 1; f[7] = 513; f[9] = 1; f[11] = 513;
  f[14] = 1; f[16] = 256; f[18] = 1000; f[21] = 1;
  return f;
}
const contains = (range, value) => assert.ok(range[0] <= value && value <= range[1], `${value} outside ${range}`);
const at = (b, t) => [intervalAdd([b.lower[0], b.lower[0]], intervalMul([b.lower[1], b.lower[1]], [t, t]))[0],
  intervalAdd([b.upper[0], b.upper[0]], intervalMul([b.upper[1], b.upper[1]], [t, t]))[1]];
function flags(r) {
  for (const k of ['compilerOperationBoundProven', 'arbitraryReassociationSupported', 'portableWgslCertificate', 'canRejectRay', 'performanceAccepted']) assert.equal(r[k], false);
}
function shuffled(values, seed) {
  const a = [...values];
  for (let i = a.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1); [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function replay(p, name, t, seed, ftz) {
  const round = v => {
    const x = Math.fround(v);
    return ftz && Math.abs(x) < 2 ** -126 ? 0 : x;
  };
  const terms = p[name].terms.map((term, i) => {
    const factors = shuffled(term.factors.map(n => n === 't' ? t : p.tokens[n]), seed + i).map(round);
    let product = factors.shift();
    for (const factor of factors) product = round(product * factor);
    return term.sign * product;
  });
  const sum = shuffled(terms, seed);
  // Selected left/right and balanced sum trees, not an exhaustive family proof.
  if (seed % 2) return sum.reduce((a, b) => round(round(a) + round(b)), 0);
  while (sum.length > 1) {
    const a = sum.shift(), b = sum.shift(); sum.push(round(round(a) + round(b)));
  }
  return sum[0];
}

test('32 selected product/signed-sum orders stay inside the family budgets', () => {
  const f = frame(); f[0] = 100; f[1] = -20; f[2] = 8;
  f[4] = 0.5; f[5] = -0.25; f[6] = 0.125; f[20] = 0.25; f[21] = 0.75;
  const ro = [-500, 20, 30], rd = [0.5, -0.25, 0.125];
  const r = bound(f, ro, rd, 0, 1024), p = buildPointMeridianPolynomial(f, ro, rd, 0, 1024);
  flags(r); assert.equal(r.budgets.x.N, 20); assert.equal(r.budgets.h.N, 61);
  for (let seed = 1; seed <= 32; seed++) for (const t of [0, 0.5, 32, 1024]) {
    for (const name of ['x', 'h']) contains(at(r.budgets[name], t), replay(p, name, t, seed, false));
  }
});

test('subnormal operand flushing and severe cancellation are included', () => {
  const f = frame(); f[4] = 2 ** -149;
  const ro = [2 ** 29, 0, 0], rd = [0.5, 0, 0];
  const r = bound(f, ro, rd, 0, 16), p = buildPointMeridianPolynomial(f, ro, rd, 0, 16);
  assert.ok(r.budgets.x.E0 >= 2 ** -120);
  for (const ftz of [false, true]) for (let seed = 1; seed <= 32; seed++) {
    contains(at(r.budgets.x, 16), replay(p, 'x', 16, seed, ftz));
  }
  const c = frame(); c[0] = 2 ** 29;
  const cancellation = bound(c, [2 ** 29, 0, 0], [1, 0, 0], 0, 1);
  assert.equal(cancellation.coordinate, null); assert.equal(cancellation.conditionalExpandedNoEntry, false);
  assert.ok(cancellation.budgets.x.E0 > 0);
});

test('horizon/axis domains fail closed and unsupported factors or malformed inputs throw', () => {
  const f = frame();
  for (const [ro, rd] of [[[0, 0, 0], [0, 1, 0]], [[-100, 0, -2000], [1, 0, 1]]]) {
    const r = bound(f, ro, rd, 0, 1);
    assert.equal(r.coordinate, null); assert.equal(r.conditionalExpandedNoEntry, false); flags(r);
  }
  for (const index of [4, 9, 14, 20, 21]) {
    const bad = frame(); bad[index] = 2;
    assert.throws(() => bound(bad, [-100, 0, 0], [1, 0, 0], 0, 1), /bounded small factors/);
  }
  assert.throws(() => bound(f, [-100, 0, 0], [2, 0, 0], 0, 1));
  assert.throws(() => bound(f, [2 ** 30, 0, 0], [1, 0, 0], 0, 1));
  assert.throws(() => bound(Array(32), [-100, 0, 0], [1, 0, 0], 0, 1));
});

test('coefficients are dense finite frozen copies and no host atan oracle is used', () => {
  const f = frame(), ro = [-1000, 0, 0], before = f.slice();
  const oldAtan = Math.atan, oldAtan2 = Math.atan2;
  let r;
  try {
    Math.atan = Math.atan2 = () => { throw Error('host atan forbidden'); };
    r = bound(f, ro, [-1, 0, 0], 0, 100);
  } finally { Math.atan = oldAtan; Math.atan2 = oldAtan2; }
  assert.deepEqual(f, before); assert.equal(r.conditionalExpandedNoEntry, true); flags(r);
  for (const b of Object.values(r.budgets)) for (const pair of [b.lower, b.upper]) {
    assert.equal(pair.length, 2); assert.ok(pair.every(Number.isFinite));
    assert.ok(Object.hasOwn(pair, 0) && Object.hasOwn(pair, 1)); assert.ok(Object.isFrozen(pair));
  }
  assert.ok(Object.isFrozen(r)); f[16] = 99; assert.ok(r.coordinate[1] < 0);
});

test('pinned arguments and observed standalone shell: only root two is family-excluded', () => {
  const fixture = JSON.parse(readFileSync(new URL('../docs/evidence/point-meridian-qualification-20261107/inputs.json', import.meta.url)));
  const raw = Buffer.alloc(128); fixture.frameWords.forEach((v, i) => raw.writeUInt32LE(v, i * 4));
  const sha = b => createHash('sha256').update(b).digest('hex');
  assert.equal(sha(raw), '2bdcf6911a87caddd9a6218b1f9d9e2c7cc0f258d86c9599e0171fbb5674cf22');
  const f = Float32Array.from({ length: 32 }, (_, i) => raw.readFloatLE(i * 4));
  const args = verifiedEvidence(new URL('../docs/evidence/solar-root-arguments-20261107/', import.meta.url)).get('arguments.bin');
  assert.equal(sha(args), '63e56f801f2b851b82ca711690c7e55554991a2e88f8b623d5309bf559cfa4fc');
  const shell = verifiedEvidence(new URL('../docs/evidence/point-shell-observer-20261107/', import.meta.url));
  const queries = shell.get('queries.bin'), outputs = shell.get('normal.bin');
  assert.equal(sha(queries), '0f68c0481c1706dd548bbcd40158d7f41e2e729de848f361a4352d01a94646b9');
  assert.equal(sha(outputs), '09426b3c3817ec3183e6b8b5f7c43231866dba709658d5ead5f9a1a3b96dcaee');
  for (let i = 0; i < 2; i++) {
    const a = Array.from({ length: 22 }, (_, j) => args.readFloatLE(i * 88 + j * 4));
    const q = queries.subarray(i * 32, i * 32 + 32);
    assert.ok(q.subarray(0, 12).equals(args.subarray(i * 88, i * 88 + 12)));
    assert.ok(q.subarray(16, 28).equals(args.subarray(i * 88 + 12, i * 88 + 24)));
    for (const end of [a[7], outputs.readFloatLE(i * 16 + 12), a[21]]) {
      const r = bound(f, a.slice(0, 3), a.slice(3, 6), a[20], end);
      assert.equal(r.conditionalExpandedNoEntry, i === 1); flags(r);
      if (i === 1) assert.ok(r.coordinate[1] < 0);
    }
  }
  // Standalone observed shell bounds are not asserted equal to inlined Solar;
  // even the full incoming interval result is conditional on the named family.
});
