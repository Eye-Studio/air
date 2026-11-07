import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { qualifyPointMeridian as qualify } from '../tools/point-meridian-qualification.mjs';

function frame() {
  const f = new Float32Array(32);
  f[3] = 10; f[4] = 1; f[7] = 5; f[9] = 1; f[11] = 5;
  f[14] = 1; f[16] = 2; f[18] = 10; f[21] = 1;
  return f;
}

test('pinned retained roots qualify only the second F64 model as west no-entry', () => {
  const inputs = JSON.parse(readFileSync(new URL('../docs/evidence/point-meridian-qualification-20261107/inputs.json', import.meta.url)));
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const frameBytes = Buffer.alloc(128);
  assert.equal(inputs.frameWords.length, 32);
  inputs.frameWords.forEach((word, i) => frameBytes.writeUInt32LE(word, i * 4));
  assert.equal(hash(frameBytes), '2bdcf6911a87caddd9a6218b1f9d9e2c7cc0f258d86c9599e0171fbb5674cf22');
  assert.equal(inputs.frameSha256, hash(frameBytes));
  assert.equal(inputs.currentCaptureSha256, 'bedb82a5c29a9902aed0dd931e0006b9ff75cfb18a15ad23937730e2ca50d68b');
  assert.equal(inputs.argumentSourceCaptureSha256, 'b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d');
  const evidence = verifiedEvidence(new URL('../docs/evidence/solar-root-arguments-20261107/', import.meta.url));
  const args = evidence.get('arguments.bin');
  assert.equal(args.length, 176);
  assert.equal(hash(args), '63e56f801f2b851b82ca711690c7e55554991a2e88f8b623d5309bf559cfa4fc');
  assert.equal(inputs.argumentBytesSha256, hash(args));
  const f = Float32Array.from({ length: 32 }, (_, i) => frameBytes.readFloatLE(i * 4));
  for (let i = 0; i < 2; i++) {
    const words = Array.from({ length: 22 }, (_, j) => args.readFloatLE(i * 88 + j * 4));
    const result = qualify(f, words.slice(0, 3), words.slice(3, 6), words[20], words[21]);
    // Rounded F64 computations of the affine model, not exact-real arithmetic
    // proofs and not a certificate for actual rounded WGSL coordinates.
    assert.ok(Math.abs(result.endpoints[0].longitudeCoordinate - [132.99503, -0.150637][i]) < 0.00002);
    assert.ok(Math.abs(result.determinant - [-3892.001, -406.061][i]) < 0.002);
    assert.equal(result.positiveH, true);
    assert.equal(result.modelNoEntry, i === 1);
    if (i === 1) assert.equal(result.classification, 'west-no-entry');
    for (const key of ['canRejectRay', 'portableWgslCertificate', 'performanceAccepted']) {
      assert.equal(result[key], false); assert.equal(inputs[key], false);
    }
  }
});

test('west/east whole intervals and determinant direction', () => {
  for (const sign of [-1, 1]) {
    const r = qualify(frame(), [sign * 10, 0, 0], [sign, 0, 0], 0, 10);
    assert.equal(r.classification, sign < 0 ? 'west-no-entry' : 'east-no-entry');
    assert.equal(r.determinant, sign * 10);
    assert.equal(r.modelNoEntry, true);
    assert.equal(r.canRejectRay, false); assert.equal(r.portableWgslCertificate, false);
    assert.equal(r.performanceAccepted, false);
    assert.ok(Object.isFrozen(r.endpoints[0]));
  }
});

test('initially outside can enter; horizon sentinel can become positive', () => {
  const entering = qualify(frame(), [-10, 0, 0], [1, 0, 0], 0, 10);
  assert.equal(entering.modelNoEntry, false);
  assert.equal(entering.endpoints[1].longitudeCoordinate, 2);
  const horizon = qualify(frame(), [-10, 0, -20], [1, 0, 2], 0, 10);
  assert.equal(horizon.classification, 'unresolved-horizon');
  assert.equal(horizon.endpoints[0].longitudeCoordinate, null);
  assert.equal(horizon.endpoints[1].longitudeCoordinate, 2);
});

test('constant angle, point interval, negative zero and caller ownership', () => {
  const f = frame(), before = f.slice(), ro = [-0, 0, 0];
  const r = qualify(f, ro, [-0, 1, 0], -0, 0);
  assert.equal(r.monotonicity, 'constant'); assert.equal(r.modelNoEntry, false);
  assert.deepEqual(f, before); assert.ok(Object.is(ro[0], -0));
  f[16] = 99; assert.equal(r.endpoints[0].longitudeCoordinate, 2);
  const toward = qualify(frame(), [-10, 0, 0], [1, 0, 0], 0, 1);
  assert.equal(toward.classification, 'west-no-entry');
});

test('malformed, sparse, shared, non-F32 and unsupported domains reject', () => {
  const run = (f = frame(), ro = [0, 0, 0], rd = [1, 0, 0], lo = 0, hi = 1) => qualify(f, ro, rd, lo, hi);
  assert.throws(() => run(Array(32)));
  assert.throws(() => run(frame(), Array(3)));
  assert.throws(() => run(frame(), [0.1, 0, 0]));
  assert.throws(() => run(frame(), [NaN, 0, 0]));
  assert.throws(() => run(frame(), [0, 0, 0], [0, -0, 0]));
  for (const pair of [[-1, 1], [2, 1], [0, Infinity], [0, 1e12 + 1]]) {
    assert.throws(() => run(frame(), [0, 0, 0], [1, 0, 0], ...pair));
  }
  for (const [index, value] of [[7, 2], [11, 1026], [18, 0]]) {
    const f = frame(); f[index] = value; assert.throws(() => run(f));
  }
  assert.throws(() => run(new Float32Array(new SharedArrayBuffer(128))));
});
