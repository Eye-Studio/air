import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { boundPointMeridianTree as bound, coverPointMeridianTree as cover } from '../tools/point-meridian-tree-envelope.mjs';

function frame() {
  const f = new Float32Array(32);
  f[3] = 10; f[4] = 1; f[7] = 5; f[9] = 1; f[11] = 5;
  f[14] = 1; f[16] = 2; f[18] = 10; f[21] = 1;
  return f;
}
function flags(r) {
  for (const key of ['portableWgslCertificate', 'canRejectRay', 'performanceAccepted', 'arbitraryReassociationSupported']) assert.equal(r[key], false);
}

test('strict west/east bounds enclose selected literal F32 scalar replays', () => {
  for (const sign of [-1, 1]) {
    const r = bound(frame(), [10 * sign, 0, 0], [sign, 0, 0], 0, 1);
    flags(r); assert.equal(r.classification, sign < 0 ? 'west-no-entry' : 'east-no-entry');
    for (let i = 0; i <= 32; i++) {
      const x = Math.fround(10 * sign + Math.fround(sign * Math.fround(i / 32)));
      const coordinate = Math.fround(2 + Math.fround(Math.fround(Math.atan2(x, 10)) * 10));
      assert.ok(coordinate >= r.coordinate[0] && coordinate <= r.coordinate[1]);
    }
    assert.ok(Object.isFrozen(r.intermediate.position[0]));
  }
});

test('entering, horizon crossing and uncertain atan2 axes remain unresolved', () => {
  for (const [ro, rd, end] of [
    [[-10, 0, 0], [1, 0, 0], 10],
    [[-10, 0, -20], [1, 0, 2], 10],
    [[-0, 0, 0], [0, 1, 0], 1],
  ]) {
    const r = bound(frame(), ro, rd, 0, end);
    assert.equal(r.conditionalTreeNoEntry, false); flags(r);
  }
});

test('input validation throws; unsupported arithmetic returns unresolved without mutation', () => {
  assert.throws(() => bound(Array(32), [0, 0, 0], [1, 0, 0], 0, 1));
  assert.throws(() => bound(frame(), [0.1, 0, 0], [1, 0, 0], 0, 1));
  assert.throws(() => bound(frame(), [0, 0, 0], [0, 0, 0], 0, 1));
  assert.throws(() => bound(frame(), [0, 0, 0], [1, 0, 0], 2, 1));
  assert.throws(() => bound(new Float32Array(new SharedArrayBuffer(128)), [0, 0, 0], [1, 0, 0], 0, 1));
  const f = frame(), ro = [-10, 0, 0], before = f.slice();
  const r = bound(f, ro, [-1, 0, 0], 0, 1);
  assert.deepEqual(f, before); assert.deepEqual(ro, [-10, 0, 0]);
  f[16] = 100; assert.ok(r.coordinate[1] < 0);
  const huge = frame(); huge[4] = Math.fround(1e35);
  assert.equal(bound(huge, ro, [-1, 0, 0], 0, 1).operationTreeSupported, false);
});

test('pinned retained roots: accepted prefixes are not whole-root certificates', () => {
  const inputs = JSON.parse(readFileSync(new URL('../docs/evidence/point-meridian-qualification-20261107/inputs.json', import.meta.url)));
  const hash = b => createHash('sha256').update(b).digest('hex');
  const raw = Buffer.alloc(128);
  inputs.frameWords.forEach((v, i) => raw.writeUInt32LE(v, i * 4));
  assert.equal(hash(raw), '2bdcf6911a87caddd9a6218b1f9d9e2c7cc0f258d86c9599e0171fbb5674cf22');
  const f = Float32Array.from({ length: 32 }, (_, i) => raw.readFloatLE(i * 4));
  const args = verifiedEvidence(new URL('../docs/evidence/solar-root-arguments-20261107/', import.meta.url)).get('arguments.bin');
  assert.equal(args.length, 176);
  assert.equal(hash(args), '63e56f801f2b851b82ca711690c7e55554991a2e88f8b623d5309bf559cfa4fc');
  for (let i = 0; i < 2; i++) {
    const a = Array.from({ length: 22 }, (_, j) => args.readFloatLE(i * 88 + j * 4));
    const prefix = bound(f, a.slice(0, 3), a.slice(3, 6), a[20], a[7]);
    const full = bound(f, a.slice(0, 3), a.slice(3, 6), a[20], a[21]);
    flags(prefix); flags(full);
    assert.deepEqual(prefix.interval, [a[20], a[7]]);
    assert.equal(full.conditionalTreeNoEntry, false);
    assert.match(prefix.scope, /not a whole-root/);
    // Fixed operation-tree consistency, not an independent portable theorem.
    assert.equal(prefix.operationTreeSupported, true);
    assert.equal(prefix.classification, 'unresolved-support');
    assert.equal(prefix.conditionalTreeNoEntry, false);
    assert.deepEqual(prefix.coordinate, [
      [132.86740112304688, 133.08253479003906],
      [-0.3134765923023224, 0.008941651321947575],
    ][i]);
    assert.equal(full.coordinate, null);
    assert.equal(full.reason, 'Nonpositive or uncertain horizontal horizon');
    const prefixCover = cover(f, a.slice(0, 3), a.slice(3, 6), a[20], a[7]);
    const fullCover = cover(f, a.slice(0, 3), a.slice(3, 6), a[20], a[21]);
    flags(prefixCover); flags(fullCover);
    assert.equal(prefixCover.conditionalTreeNoEntry, i === 1);
    if (i === 1) {
      assert.equal(prefixCover.leaves.length, 2); assert.equal(prefixCover.evaluations, 3);
      assert.equal(prefixCover.unresolvedLeaves, 0);
      assert.ok(prefixCover.leaves.every(leaf => leaf.envelope.coordinate[1] < 0));
    }
    assert.equal(fullCover.conditionalTreeNoEntry, false);
    assert.ok(fullCover.unresolvedLeaves > 0);
    for (const r of [prefixCover, fullCover]) {
      assert.equal(r.leaves[0].envelope.interval[0], r.interval[0]);
      assert.equal(r.leaves.at(-1).envelope.interval[1], r.interval[1]);
      r.leaves.slice(1).forEach((leaf, k) => assert.equal(leaf.envelope.interval[0], r.leaves[k].envelope.interval[1]));
      assert.ok(r.leaves.length <= r.maxLeaves); assert.ok(r.evaluations <= 2 * r.maxLeaves - 1);
    }
  }
});

test('bounded interval cover cannot hide unresolved leaves or lose endpoint coverage', () => {
  for (const options of [{maxLeaves: 1}, {maxDepth: 0}, {maxLeaves: 7, maxDepth: 3}]) {
    const r = cover(frame(), [-10, 0, 0], [1, 0, 0], 0, 10, options);
    assert.equal(r.conditionalTreeNoEntry, false); assert.ok(r.unresolvedLeaves > 0);
    assert.equal(r.leaves[0].envelope.interval[0], 0);
    assert.equal(r.leaves.at(-1).envelope.interval[1], 10);
    r.leaves.slice(1).forEach((leaf, i) => assert.equal(leaf.envelope.interval[0], r.leaves[i].envelope.interval[1]));
    assert.ok(r.leaves.length <= r.maxLeaves); assert.ok(r.evaluations <= 2 * r.maxLeaves - 1);
    flags(r); assert.ok(Object.isFrozen(r.leaves));
  }
  const point = cover(frame(), [-10, 0, 0], [-1, 0, 0], 1, 1);
  assert.equal(point.leaves.length, 1); assert.equal(point.conditionalTreeNoEntry, true);
  for (const options of [{maxLeaves: 0}, {maxLeaves: 257}, {maxLeaves: 1.5}, {maxDepth: -1}, {maxDepth: 17}]) {
    assert.throws(() => cover(frame(), [-10, 0, 0], [-1, 0, 0], 0, 1, options), /Bounded cover/);
  }
});

test('tree bounds do not inherit host atan accuracy from input validation', () => {
  const original = Math.atan2;
  try {
    Math.atan2 = () => { throw Error('Host atan2 must not be called'); };
    const r = cover(frame(), [-10, 0, 0], [-1, 0, 0], 0, 1);
    assert.equal(r.conditionalTreeNoEntry, true);
  } finally { Math.atan2 = original; }
});
