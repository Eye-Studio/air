import test from 'node:test';
import assert from 'node:assert/strict';
import { createReliefWorldDomainCases as create, analyzeReliefWorldDomainReadback as analyze } from '../tools/relief-world-domain-cases.mjs';

const cohort = () => ({ results: [{ index: 7, expectedRoot: 1, ray: { origin: [0, 0, 0], direction: [1, 0, 0], minimumT: 0, maximumT: 2 },
  cover: { leaves: [{ interval: [0, 1.1] }, { interval: [1.1, 2] }] } }] });
const samples = [{ queryIndex: 7, leafIndex: 0, kind: 'leaf', parameter: .5, origin: [0, 0, 0], direction: [1, 0, 0] },
  { queryIndex: 7, leafIndex: 1, kind: 'leaf', parameter: 1.5, origin: [0, 0, 0], direction: [1, 0, 0] },
  { queryIndex: 7, kind: 'hit-root-control', parameter: 1, origin: [0, 0, 0], direction: [1, 0, 0] }];
function poisoned(size) { const b = Buffer.alloc(size); for (let i = 0; i < size; i += 4) b.writeUInt32LE(0x7fc0a111, i); return b; }
function raw(changed = false) {
  const b = poisoned((samples.length + 4) * 80);
  samples.forEach((s, i) => { for (let k = 0; k < 20; k++) b.writeFloatLE(0, i * 80 + k * 4);
    [s.parameter, changed ? 16 : 0, 0].forEach((v, k) => b.writeFloatLE(v, i * 80 + k * 4));
    b.writeFloatLE(100, i * 80 + 16); b.writeFloatLE(200, i * 80 + 20);
  }); return b;
}
function output(p) {
  const b = poisoned((p.count + 4) * 48);
  p.rows.forEach((r, i) => {
    const min = 2 ** -126, next = min + 2 ** -149, positive = r.control === 'positive-min-normal';
    const v = r.kind === 'arithmetic-control' ? [positive ? min : -next, r.group === 'changed' ? 16 : 0, 0, 1,
      positive ? next : -min, r.group === 'changed' ? 16 : 0, 0, 0, 0, 0, 0, 0]
      : r.kind === 'invalid' ? Array(12).fill(0) : [r.minimumT, r.group === 'changed' ? 16 : 0, 0, 1,
      r.maximumT, r.group === 'changed' ? 16 : 0, 0, 1, 99, 101, 199, 201];
    v.forEach((x, k) => b.writeFloatLE(x, i * 48 + k * 4));
  }); return b;
}
const run = (p, b, n = raw(), c = raw(true), s = samples, options) => analyze(p, b, n, c, s, options);

test('all leaves, outward endpoints, root points and four invalid controls per group pack world-only ABI', () => {
  const c = cohort(), before = JSON.stringify(c), p = create(c);
  assert.equal(p.count, 18); assert.equal(p.bytes.length, 18 * 32); assert.equal(p.leafCount, 2);
  assert.equal(JSON.stringify(c), before);
  assert.ok(p.rows[0].maximumT >= 1.1); assert.ok(p.rows[1].minimumT <= 1.1);
  assert.deepEqual(p.rows[0].interval, [0, 1.1]);
  p.rows.forEach((r, i) => { assert.equal(p.bytes.readFloatLE(i * 32 + 4), r.group === 'changed' ? 16 : 0); });
  assert.equal(p.rows.filter(r => r.kind === 'hit-root-control').length, 2);
  assert.equal(p.rows.filter(r => r.kind === 'invalid').length, 8);
  assert.equal(p.rows.filter(r => r.kind === 'arithmetic-control').length, 4);
  p.rows[0].interval[0] = 99; assert.equal(c.results[0].cover.leaves[0].interval[0], 0);
});

test('whole intervals contain matched actual samples and root point observations', () => {
  const p = create(cohort()), report = run(p, output(p));
  assert.equal(report.intervals, 4); assert.equal(report.pointCases, 2); assert.equal(report.invalidControls, 8);
  assert.equal(report.positionSupported, 10); assert.equal(report.coordinateSupported, 6);
  assert.equal(report.arithmeticControls, 4);
  assert.equal(report.coreAdmittedIntervals, 4);
  assert.equal(report.checkedPositionLanes, 18); assert.equal(report.checkedCoordinateLanes, 12);
  assert.equal(report.positionEscapes, 0); assert.equal(report.coordinateEscapes, 0);
  for (const [key, v] of Object.entries(report)) if (key === 'canRejectRay' || /Certificate$|Accepted$/.test(key)) assert.equal(v, false);
});

test('position/coordinate escapes are reported and unresolved projection stays explicit', () => {
  const p = create(cohort()), b = output(p), n = raw();
  n.writeFloatLE(1000, 0); n.writeFloatLE(300, 16);
  let r = run(p, b, n); assert.equal(r.positionEscapes, 1); assert.equal(r.coordinateEscapes, 1);
  b.writeFloatLE(0, 7 * 4); for (let k = 8; k < 12; k++) b.writeFloatLE(0, k * 4);
  r = run(p, b); assert.equal(r.coordinateUnresolved, 5); assert.equal(r.coordinateSupported, 5);
});

test('flags, fallback sentinels, ordering, nonfinite, tails and truncation reject', () => {
  const p = create(cohort());
  for (const [lane, value] of [[3, 2], [7, NaN], [0, 10], [8, 102], [36 + 3, 1]]) {
    const b = output(p); b.writeFloatLE(value, lane * 4); assert.throws(() => run(p, b));
  }
  const b = output(p); b.writeUInt32LE(0, b.length - 4); assert.throws(() => run(p, b));
  assert.throws(() => run(p, output(p).subarray(0, 48)));
  assert.throws(() => run(p, Buffer.from(new SharedArrayBuffer((p.count + 4) * 48))));
});

test('omission requires explicit mode and all records plus tails remain poison', () => {
  const p = create(cohort()), b = poisoned((p.count + 4) * 48);
  assert.throws(() => run(p, b)); assert.equal(run(p, b, raw(), raw(true), samples, { omitted: true }).omitted, true);
  b.writeUInt32LE(0, 0); assert.throws(() => run(p, b, raw(), raw(true), samples, { omitted: true }));
});

test('dense bounded metadata, tiling, packed identity, observed ownership and roots fail closed', () => {
  for (const edit of [c => { c.results = Array(1); }, c => { c.results[0].ray.origin = Array(3); },
    c => { c.results[0].cover.leaves[1].interval[0] = 1.2; }, c => { c.results[0].ray.direction = [0, 0, 0]; },
    c => { c.results[0].ray.maximumT = Infinity; }]) { const c = cohort(); edit(c); assert.throws(() => create(c)); }
  const p = create(cohort()); p.bytes.writeFloatLE(2, 0); assert.throws(() => run(p, output(p)));
  for (const edit of [s => { s[0].leafIndex = 3; }, s => { s[0].origin[1] = 1; }, s => { s[2].parameter = 1.25; },
    s => { delete s[1]; }]) { const s = structuredClone(samples); edit(s); const q = create(cohort()); assert.throws(() => run(q, output(q), raw(), raw(true), s)); }
  const q = create(cohort()), n = raw(); n.writeUInt32LE(0, n.length - 4); assert.throws(() => run(q, output(q), n));
});

test('signed arithmetic controls pack exact worlds and reject minNormal without the outward endpoint', () => {
  const p = create(cohort()), min = 2 ** -126, next = min + 2 ** -149;
  const a = Math.fround(2 ** -63 * (1 + 2 ** -23)), b = Math.fround(2 ** -63 * (1 - 2 ** -24));
  for (const [i, row] of p.rows.entries()) if (row.kind === 'arithmetic-control') {
    const sign = row.control === 'positive-min-normal' ? 1 : -1;
    assert.deepEqual(row.origin, [0, row.group === 'changed' ? 16 : 0, 0]);
    assert.deepEqual(row.direction, [sign * a, 0, 0]);
    assert.deepEqual(row.interval, [b, b]); assert.equal(row.queryIndex, 7);
    assert.equal(p.bytes.readFloatLE(i * 32 + 16), sign * a);
    assert.equal(p.bytes.readFloatLE(i * 32 + 12), b); assert.equal(p.bytes.readFloatLE(i * 32 + 28), b);
    const wrong = output(p);
    wrong.writeFloatLE(sign * min, i * 48 + (sign > 0 ? 16 : 0));
    assert.throws(() => run(p, wrong), /directed endpoints/);
    const unsupported = output(p); unsupported.fill(0, i * 48, (i + 1) * 48);
    assert.throws(() => run(p, unsupported), /directed endpoints/);
    assert.ok(next > min);
  }
  for (const edit of [r => { r.control = 'unknown'; }, r => { r.direction = Array(3); },
    r => { r.interval = Array(2); }, r => { r.queryIndex = 999; }]) {
    const q = create(cohort()), row = q.rows.find(r => r.kind === 'arithmetic-control'); edit(row);
    assert.throws(() => run(q, output(q)));
  }
});
