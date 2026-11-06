import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { verifyReliefFrameUniformReadback } from '../tools/verify-relief-frame-uniform-readback.mjs';

const evidence = new URL('../docs/evidence/relief-frame-uniform-20261106/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('report.json', evidence)));
const buffers = Object.fromEntries(report.artifacts.map(a => [a.name,
  gunzipSync(readFileSync(new URL(a.name + '.gz', evidence)), { maxOutputLength: 2 * 1024 * 1024 })]));
// One bounded decompression of the independently retained prior field.
const field = gunzipSync(readFileSync(new URL('../docs/evidence/relief-texture-20261106/textureProbe.bin.gz', import.meta.url)),
  { maxOutputLength: 21 * 1024 * 1024 });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const verify = (r = report, b = buffers, f = field) => verifyReliefFrameUniformReadback(r, b, f);
function mutate(changes) {
  const r = structuredClone(report), b = { ...buffers };
  for (const [name, edit] of changes) {
    b[name] = Buffer.from(b[name]); edit(b[name]);
    r.artifacts.find(a => a.name === name).sha256 = sha(b[name]);
    if (name === 'framePacket.bin') r.frameUniform.sha256 = sha(b[name]);
  }
  return [r, b];
}
const word = (name, at, value) => [name, b => b.writeUInt32LE(value, at)];
const flip = (name, at) => [name, b => { b[at] ^= 1; }];
const roots = ['root.bin', 'frameRoot.bin'];
const colors = ['reference.bin', 'frameReference.bin'];

test('eleven actual artifacts verify raw actor frame, three probes, positive roots and sky without acceptance', () => {
  const result = verify();
  assert.equal(result.valid, true); assert.equal(result.artifacts, 11);
  assert.equal(result.fieldBytes, 20635844); assert.equal(result.frameWords, 32);
  assert.equal(result.frameUniform.bytes, 144); assert.equal(result.frameUniform.descriptor, 2695220);
  assert.equal(result.frameUniform.sha256, 'f5619911ddb46b62a7acb5f1bed13da9b3257c029ba8005ae98cf466bb6b1d07');
  assert.equal(result.queries, 11463); assert.equal(result.positiveRoots, 5719);
  for (const key of ['sourceAccepted', 'ordinarySceneAccepted', 'qualityAccepted', 'performanceAccepted', 'fullSceneAccepted']) assert.equal(result[key], false);
  assert.match(result.evidence, /not runtime attestation, root sensitivity/);
});

test('pinned prior field cannot be replaced by metadata, truncation or a rehashed field mutant', () => {
  for (const f of [undefined, {}, field.subarray(0, field.length - 4), new Uint8Array(0)]) {
    assert.throws(() => verifyReliefFrameUniformReadback(report, buffers, f), /Pinned prior field/);
  }
  const changed = Buffer.from(field); changed[changed.length - 1] ^= 1;
  assert.throws(() => verify({ ...report, fieldSha256: sha(changed) }, buffers, changed), /Pinned prior field/);
});

test('success, count, packet metadata and acceptance claims are checked independently', () => {
  for (const change of [{ ok: false }, { errors: ['device lost'] }, { errors: null }, { fieldBytes: 0 },
    { fieldSha256: '0'.repeat(64) }, { queries: 11462 }, { positiveRoots: 0 },
    { rootSha256: '0'.repeat(64) }, { colorSha256: '0'.repeat(64) }, { frameUniform: null },
    { performanceAccepted: true }, { fullSceneAccepted: true }, { qualityAccepted: true },
    { sourceAccepted: true }, { ordinarySceneAccepted: true }, { performanceAccepted: undefined }]) {
    assert.throws(() => verify({ ...report, ...change }));
  }
  for (const change of [{ bytes: 128 }, { descriptor: 2695221 }, { sha256: '0'.repeat(64) }]) {
    assert.throws(() => verify({ ...report, frameUniform: { ...report.frameUniform, ...change } }), /packet metadata/);
  }
  const result = verify({ ...report, samples: [], timestamps: false, label: 'not a quality or cost admission',
    frameUniform: { ...report.frameUniform, qualityAccepted: true } });
  assert.equal(result.performanceAccepted, false);
  assert.equal(result.qualityAccepted, false);
  assert.deepEqual(result.frameUniform, report.frameUniform, 'unverified nested claims must not propagate');
});

test('exact artifact set rejects missing, duplicate, foreign and extra entries/buffers', () => {
  for (const edit of [r => r.artifacts.pop(), r => r.artifacts.push(r.artifacts[0]),
    r => { r.artifacts[0] = r.artifacts[1]; }, r => { r.artifacts[0] = null; },
    r => { r.artifacts[0].name = '../foreign.bin'; }]) {
    const r = structuredClone(report); edit(r);
    assert.throws(() => verify(r), /eleven artifact entries/);
  }
  assert.throws(() => verify(report, { ...buffers, foreign: Buffer.alloc(0) }), /eleven artifact buffers/);
});

for (const artifact of report.artifacts) {
  test(`${artifact.name}: extent, hash and buffer type cannot be waived by rehashed metadata`, () => {
    const name = artifact.name;
    assert.throws(() => verify(report, { ...buffers, [name]: undefined }), /Artifact extent/);
    assert.throws(() => verify(report, { ...buffers, [name]: new Uint8Array(0) }), /Artifact extent/);
    for (const delta of [-4, 4]) {
      const r = structuredClone(report), b = { ...buffers };
      b[name] = delta < 0 ? b[name].subarray(0, b[name].length - 4) : Buffer.concat([b[name], Buffer.alloc(4)]);
      Object.assign(r.artifacts.find(a => a.name === name), { bytes: b[name].length, sha256: sha(b[name]) });
      assert.throws(() => verify(r, b), /Artifact extent/);
    }
    const r = structuredClone(report); r.artifacts.find(a => a.name === name).sha256 = '0'.repeat(64);
    assert.throws(() => verify(r), /Artifact hash/);
  });
}

test('rehashed packet descriptor, every padding byte and raw frame changes reject', () => {
  for (const value of [0, 0xffffffff, 2695221]) {
    assert.throws(() => verify(...mutate([word('framePacket.bin', 0, value)])), /actor descriptor/);
  }
  for (let at = 4; at < 16; at++) assert.throws(() => verify(...mutate([flip('framePacket.bin', at)])), /padding/);
  for (const at of [16, 140]) assert.throws(() => verify(...mutate([flip('framePacket.bin', at)])), /pinned raw field/);
});

test('coordinated rehashed packet and probe changes cannot replace the pinned field frame', () => {
  const changes = [flip('framePacket.bin', 16), flip('frameProbe.bin', 0), flip('frameProbe-fallback.bin', 0), flip('frameProbe-changed.bin', 0)];
  assert.throws(() => verify(...mutate(changes)), /pinned raw field/);
});

test('normal and descriptor-fallback probes must preserve all 128 bytes', () => {
  for (const name of ['frameProbe.bin', 'frameProbe-fallback.bin']) for (const at of [0, 124]) {
    assert.throws(() => verify(...mutate([flip(name, at)])), /Normal frame probe|fallback probe/);
  }
});

test('changed uniform probe must differ at exactly bit zero of its first word', () => {
  const name = 'frameProbe-changed.bin';
  for (const value of [buffers['frameProbe.bin'].readUInt32LE(0),
    (buffers['frameProbe.bin'].readUInt32LE(0) ^ 2) >>> 0, 0x7f800000]) {
    assert.throws(() => verify(...mutate([word(name, 0, value)])), /flip only first word/);
  }
  for (const at of [4, 127]) assert.throws(() => verify(...mutate([flip(name, at)])), /flip only first word/);
});

test('rehashed queries must preserve all origin, direction, padding and final bytes', () => {
  for (const at of [0, 12, 16, 28, buffers['queries.bin'].length - 1]) {
    assert.throws(() => verify(...mutate([flip('queries.bin', at)])), /Pinned complete query/);
  }
});

test('root identities and pinned values reject individual and coordinated mutations', () => {
  for (const name of roots) assert.throws(() => verify(...mutate([flip(name, buffers[name].length - 4)])), /Full root bit identity/);
  const positive = Array.from({ length: 11463 }, (_, i) => i * 4).find(at => buffers['root.bin'].readFloatLE(at) > 0);
  for (const bits of [0x7fc0a111, 0x7f800000, 0xff800000]) {
    assert.throws(() => verify(...mutate(roots.map(name => word(name, positive, bits)))), /Nonfinite retained root/);
  }
  assert.throws(() => verify(...mutate(roots.map(name => word(name, positive, 0xbf800000)))), /Positive-root coverage/);
  assert.throws(() => verify(...mutate(roots.map(name => flip(name, positive)))), /Pinned full root/);
});

test('direction control requires exact -1 and omission requires exact NaN poison, including tails', () => {
  for (const at of [0, 45848]) {
    for (const bits of [0xff800000, 0xc0000000, 0, 0x80000000, 0x7fc0a111]) {
      assert.throws(() => verify(...mutate([word('frameRoot-changed.bin', at, bits)])), /exact -1\.0 miss/);
    }
    for (const bits of [0, 0xbf800000, 0x7fc00000]) {
      assert.throws(() => verify(...mutate([word('frameRoot-omitted.bin', at, bits)])), /Omitted root poison/);
    }
  }
});

test('whole-sky identity and pinned bytes reject rehashed nonfinite, alpha and final-word changes', () => {
  for (const name of colors) assert.throws(() => verify(...mutate([flip(name, buffers[name].length - 4)])), /Full sky color bit identity/);
  for (const at of [0, 12, buffers['reference.bin'].length - 4]) {
    assert.throws(() => verify(...mutate(colors.map(name => word(name, at, 0x7f800000)))), /Pinned full sky/);
  }
});
