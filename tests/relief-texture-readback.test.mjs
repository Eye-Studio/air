import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { verifyReliefTextureReadback } from '../tools/verify-relief-texture-readback.mjs';

const evidence = new URL('../docs/evidence/relief-texture-20261106/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('report.json', evidence)));
// Load the 20MiB field exactly once; mutants clone only the modified artifact.
const buffers = Object.fromEntries(report.artifacts.map(a => [a.name,
  gunzipSync(readFileSync(new URL(a.name + '.gz', evidence)), { maxOutputLength: 21 * 1024 * 1024 })]));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function mutate(changes) {
  const r = structuredClone(report), b = { ...buffers };
  for (const [name, edit] of changes) {
    b[name] = Buffer.from(b[name]);
    edit(b[name]);
    r.artifacts.find(a => a.name === name).sha256 = sha(b[name]);
  }
  return [r, b];
}
const word = (name, at, value) => [name, b => b.writeUInt32LE(value, at)];
const flip = (name, at) => [name, b => { b[at] ^= 1; }];
const rootNames = ['root.bin', 'textureRoot.bin'];
const colors = ['reference.bin', 'textureReference.bin'];

test('all eight actual retained artifacts match exact field, positive roots, sky and controls without acceptance', () => {
  const result = verifyReliefTextureReadback(report, buffers);
  assert.equal(result.valid, true);
  assert.equal(result.artifacts, 8);
  assert.equal(result.fieldBytes, 20635844);
  assert.equal(result.fieldWords, 5158961);
  assert.equal(result.queries, 11463);
  assert.equal(result.positiveRoots, 5719);
  assert.deepEqual(result.texture, { format: 'r32uint', width: 1024, height: 5039, count: 5158961 });
  for (const key of ['sourceAccepted', 'ordinarySceneAccepted', 'qualityAccepted', 'performanceAccepted', 'fullSceneAccepted']) assert.equal(result[key], false);
  assert.match(result.evidence, /not runtime attestation/);
  assert.match(result.evidence, /OOB transport/);
});

test('failed runs, geometry counts, digest summaries and acceptance overrides fail closed', () => {
  for (const change of [{ ok: false }, { errors: ['validation'] }, { errors: null }, { queries: 11462 },
    { positiveRoots: 0 }, { fieldBytes: 20635848 }, { fieldSha256: '0'.repeat(64) },
    { rootSha256: '0'.repeat(64) }, { colorSha256: '0'.repeat(64) },
    { performanceAccepted: true }, { fullSceneAccepted: true }, { qualityAccepted: true },
    { sourceAccepted: true }, { ordinarySceneAccepted: true }, { performanceAccepted: undefined }, { fullSceneAccepted: undefined }]) {
    assert.throws(() => verifyReliefTextureReadback({ ...report, ...change }, buffers));
  }
  // Timing and label annotations cannot grant acceptance or replace binary checks.
  const result = verifyReliefTextureReadback({ ...report, samples: [], timestamps: false,
    label: 'FAKE SPEEDUP', qualityAccepted: false }, buffers);
  assert.equal(result.performanceAccepted, false);
  assert.equal(result.qualityAccepted, false);
  const labelled = verifyReliefTextureReadback({ ...report,
    texture: { ...report.texture, qualityAccepted: true, label: 'unsupported claim' } }, buffers);
  assert.deepEqual(labelled.texture, report.texture, 'unverified annotations must not be promoted into verified summary');
});

test('texture format, padded allocation and exact logical word count are distinct and checked', () => {
  for (const change of [{ format: 'r32float' }, { width: 512 }, { height: 5040 }, { count: 5158960 },
    { count: 1024 * 5039 }, { count: 0 }, { width: '1024' }, { height: NaN }, { count: 5158961.5 }]) {
    assert.throws(() => verifyReliefTextureReadback({ ...report, texture: { ...report.texture, ...change } }, buffers), /dimensions\/logical count/);
  }
  assert.throws(() => verifyReliefTextureReadback({ ...report, texture: null }, buffers), /dimensions\/logical count/);
});

test('artifact manifest cannot omit, duplicate, rename or add retained files', () => {
  for (const edit of [r => r.artifacts.pop(), r => r.artifacts.push(r.artifacts[0]),
    r => { r.artifacts[0] = r.artifacts[1]; }, r => { r.artifacts[0].name = '../foreign.bin'; },
    r => { r.artifacts[0] = null; }]) {
    const r = structuredClone(report); edit(r);
    assert.throws(() => verifyReliefTextureReadback(r, buffers), /eight artifact/);
  }
  const extra = { ...buffers, foreign: Buffer.alloc(0) };
  assert.throws(() => verifyReliefTextureReadback(report, extra), /eight artifact buffers/);
});

for (const artifact of report.artifacts) {
  test(`${artifact.name}: exact extent/type/hash cannot be replaced by metadata or rehashed truncation`, () => {
    const name = artifact.name;
    assert.throws(() => verifyReliefTextureReadback(report, { ...buffers, [name]: undefined }), /Artifact extent/);
    assert.throws(() => verifyReliefTextureReadback(report, { ...buffers, [name]: new Uint8Array(0) }), /Artifact extent/);
    for (const delta of [-4, 4]) {
      const b = { ...buffers }, r = structuredClone(report);
      // A truncated view does not allocate a second copy of the large field.
      b[name] = delta < 0 ? b[name].subarray(0, b[name].length - 4) : Buffer.concat([b[name], Buffer.alloc(4)]);
      Object.assign(r.artifacts.find(a => a.name === name), { bytes: b[name].length, sha256: sha(b[name]) });
      assert.throws(() => verifyReliefTextureReadback(r, b), /Artifact extent/);
    }
    const r = structuredClone(report);
    r.artifacts.find(a => a.name === name).sha256 = '0'.repeat(64);
    assert.throws(() => verifyReliefTextureReadback(r, buffers), /Artifact hash/);
  });
}

test('rehashed complete field transport mutation is rejected at first, row-boundary and final words', () => {
  for (const at of [0, 1023 * 4, 1024 * 4, buffers['textureProbe.bin'].length - 4]) {
    assert.throws(() => verifyReliefTextureReadback(...mutate([flip('textureProbe.bin', at)])), /Pinned complete field/);
  }
});

test('rehashed query origin, direction, padding and final-word mutations cannot change pinned input', () => {
  for (const at of [0, 12, 16, 28, buffers['queries.bin'].length - 1]) {
    assert.throws(() => verifyReliefTextureReadback(...mutate([flip('queries.bin', at)])), /Pinned complete query/);
  }
});

test('both root buffers must match before any pinned-root summary is trusted', () => {
  for (const name of rootNames) {
    assert.throws(() => verifyReliefTextureReadback(...mutate([flip(name, 0)])), /Full root bit identity/);
    assert.throws(() => verifyReliefTextureReadback(...mutate([flip(name, buffers[name].length - 4)])), /Full root bit identity/);
  }
});

test('jointly rehashed roots cannot hide nonfinite results, lost positive coverage or changed finite roots', () => {
  const positiveAt = Array.from({ length: report.queries }, (_, i) => i * 4).find(at => buffers['root.bin'].readFloatLE(at) > 0);
  for (const bits of [0x7f800000, 0xff800000, 0x7fc0a111]) {
    assert.throws(() => verifyReliefTextureReadback(...mutate(rootNames.map(name => word(name, positiveAt, bits)))), /Nonfinite retained root/);
  }
  assert.throws(() => verifyReliefTextureReadback(...mutate(rootNames.map(name => word(name, positiveAt, 0xbf800000)))), /Positive-root coverage/);
  assert.throws(() => verifyReliefTextureReadback(...mutate(rootNames.map(name => flip(name, positiveAt)))), /Pinned full root/);
});

test('zero-direction control must be exact -1.0, never arbitrary negative or negative infinity', () => {
  const name = 'textureRoot-changed.bin';
  for (const at of [0, buffers[name].length - 4]) for (const bits of [0xff800000, 0xc0000000, 0x80000000, 0, 0x7fc0a111]) {
    assert.throws(() => verifyReliefTextureReadback(...mutate([word(name, at, bits)])), /exact -1\.0 miss/);
  }
});

test('omission must retain the exact poison payload in every root word', () => {
  const name = 'textureRoot-omitted.bin';
  for (const at of [0, buffers[name].length - 4]) for (const bits of [0, 0xbf800000, 0x7fc00000, 0x7f800000]) {
    assert.throws(() => verifyReliefTextureReadback(...mutate([word(name, at, bits)])), /Omitted root poison/);
  }
});

test('full sky equality includes final words and joint finite/nonfinite/color-alpha mutations reject', () => {
  for (const name of colors) {
    assert.throws(() => verifyReliefTextureReadback(...mutate([flip(name, buffers[name].length - 4)])), /Full sky color bit identity/);
  }
  for (const at of [0, 12, buffers['reference.bin'].length - 4]) {
    assert.throws(() => verifyReliefTextureReadback(...mutate(colors.map(name => word(name, at, 0x7f800000)))), /Pinned full sky/);
  }
  assert.throws(() => verifyReliefTextureReadback(...mutate(colors.map(name => flip(name, 64)))), /Pinned full sky/);
});
