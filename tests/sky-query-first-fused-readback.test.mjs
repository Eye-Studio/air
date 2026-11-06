import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { verifySkyFirstFusedReadback } from '../tools/verify-sky-query-first-fused-readback.mjs';

const evidence = new URL('../docs/evidence/sky-query-first-fused-20261106/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('report.json', evidence)));
const buffers = Object.fromEntries(report.artifacts.map(a => [a.name,
  gunzipSync(readFileSync(new URL(a.name + '.gz', evidence)), { maxOutputLength: 32 * 1024 * 1024 })]));
const input = gunzipSync(readFileSync(new URL(
  '../docs/evidence/solar-input-records-20261106/solar-input-vulkan-repeat-00.airrays.gz', import.meta.url)),
{ maxOutputLength: 65 * 1024 * 1024 });
const metadata = JSON.parse(input.subarray(16, 16 + input.readUInt32LE(8)));
const raw = input.subarray(16 + input.readUInt32LE(8));
const sky = [];
for (let record = 0; record < metadata.tile.width * metadata.tile.height; record++) {
  const at = record * metadata.layout.recordStride;
  if (raw.readFloatLE(at + metadata.layout.isSpecularOffset) < 0.5
    || raw.readFloatLE(at + metadata.layout.applyReflectionOffset) < 0.5) continue;
  if (raw.readFloatLE(at + metadata.layout.leafHitDistanceOffset) < 0) sky.push(record);
}
const live = new Set(sky);
const inactive = Array.from({ length: report.records }, (_, i) => i).find(i => !live.has(i));
const tail = report.records - 1;
assert.ok(!live.has(tail), 'Pinned fixture must have an inactive final record for tail probes');
const rootNames = ['candidate-first-roots.bin', 'firstFused-first-roots.bin', 'firstFusedBadVolume-first-roots.bin'];
const readyNames = ['candidate-first-ready.bin', 'firstFused-first-ready.bin', 'firstFusedBadVolume-first-ready.bin'];
const colorNames = ['reference-colors.bin', 'candidate-colors.bin', 'firstFused-colors.bin'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function mutate(changes) {
  const r = structuredClone(report), b = { ...buffers };
  for (const [name, edit] of changes) {
    b[name] = Buffer.from(b[name]);
    edit(b[name]);
    r.artifacts.find(a => a.name === name).sha256 = sha(b[name]);
  }
  return [r, b, input];
}
const word = (name, at, value) => [name, bytes => bytes.writeUInt32LE(value, at)];
const flip = (name, at) => [name, bytes => { bytes[at] ^= 1; }];

test('14 actual artifacts prove fixed all-miss fixture consistency, not general root correctness or cost acceptance', () => {
  const result = verifySkyFirstFusedReadback(report, buffers, input);
  assert.equal(result.valid, true);
  assert.equal(result.records, 65536);
  assert.equal(result.skyRecords, 5087);
  assert.equal(result.artifacts, 14);
  assert.equal(result.positiveRoots, 0, 'No positive-root witness exists in this retained fixture');
  assert.equal(result.colorSummary.positiveRgb, 15261);
  assert.equal(result.colorSummary.colorSha256, '02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d');
  assert.equal(result.performanceAccepted, false);
  assert.equal(result.fullSceneAccepted, false);
  for (const record of sky) for (const slot of [record * 2, record * 2 + 1]) {
    for (const name of rootNames) assert.equal(buffers[name].readFloatLE(slot * 4), -1);
  }
});

test('summary counts are recomputed while failed runs and acceptance overrides reject', () => {
  const result = verifySkyFirstFusedReadback({ ...report, skyRecords: 0, positiveRoots: 999 }, buffers, input);
  assert.equal(result.skyRecords, 5087);
  assert.equal(result.positiveRoots, 0);
  for (const change of [{ firstFused: false }, { firstFused: undefined }, { records: 0 }, { records: 65535 },
    { records: 65537 }, { records: 1.5 }, { ok: false }, { errors: ['device lost'] }, { errors: null },
    { performanceAccepted: true }, { fullSceneAccepted: true }, { performanceAccepted: undefined }, { fullSceneAccepted: undefined }]) {
    assert.throws(() => verifySkyFirstFusedReadback({ ...report, ...change }, buffers, input));
  }
});

test('AIRRAY header, payload and metadata remain pinned, not caller-supplied geometry', () => {
  for (const at of [0, 8, 16, input.length - 1]) {
    const bytes = Buffer.from(input);
    bytes[at] ^= 1;
    assert.throws(() => verifySkyFirstFusedReadback(report, buffers, bytes), /Pinned Solar/);
  }
  for (const bytes of [input.subarray(0, 8), input.subarray(0, input.length - 4), Buffer.concat([input, Buffer.alloc(4)]),
    new Uint8Array(input), { skyRecordIndices: sky }]) {
    assert.throws(() => verifySkyFirstFusedReadback(report, buffers, bytes), /Pinned Solar/);
  }
});

test('artifact metadata rejects missing, duplicate, foreign, wrong-size and corrupt entries', () => {
  for (const edit of [r => r.artifacts.pop(), r => r.artifacts.push(r.artifacts[0]),
    r => { r.artifacts[0] = r.artifacts[1]; }, r => { r.artifacts[0].name = '../foreign.bin'; },
    r => { r.artifacts[0].bytes--; }, r => { r.artifacts[0].sha256 = '0'.repeat(64); }]) {
    const r = structuredClone(report);
    edit(r);
    assert.throws(() => verifySkyFirstFusedReadback(r, buffers, input), /artifact|hash\/extent/i);
  }
  for (const artifact of report.artifacts) {
    const name = artifact.name;
    assert.throws(() => verifySkyFirstFusedReadback(report, { ...buffers, [name]: undefined }, input), /hash\/extent/);
    const [r, b] = mutate([]);
    b[name] = b[name].subarray(0, b[name].length - 4);
    Object.assign(r.artifacts.find(a => a.name === name), { bytes: b[name].length, sha256: sha(b[name]) });
    assert.throws(() => verifySkyFirstFusedReadback(r, b, input), /hash\/extent/);
  }
});

for (const name of rootNames) {
  test(`rehashed ${name} root changes cannot hide behind artifact hashes`, () => {
    assert.throws(() => verifySkyFirstFusedReadback(...mutate([flip(name, sky[0] * 8)])), /bit identity|Volume control changed/);
  });
}
for (const name of readyNames) {
  test(`rehashed ${name} generation changes cannot hide behind artifact hashes`, () => {
    assert.throws(() => verifySkyFirstFusedReadback(...mutate([word(name, sky[0] * 8, 9)])), /bit identity|Volume control changed/);
  });
}

for (const [label, names, at, value, error] of [
  ['nonfinite live root', rootNames, sky[0] * 8, 0x7fc0a111, /readiness\/finite/],
  ['zero live tag', readyNames, sky[0] * 8, 0, /readiness\/finite/],
  ['wrong live generation', readyNames, sky[0] * 8, 9, /readiness\/finite/],
  ['inactive root', rootNames, inactive * 8, 0, /Inactive fused root/],
  ['inactive ready tag', readyNames, inactive * 8, 7, /Inactive fused root/],
  ['root buffer tail', rootNames, tail * 8 + 4, 0, /Inactive fused root/],
  ['ready buffer tail', readyNames, tail * 8 + 4, 7, /Inactive fused root/],
]) {
  test(`coordinated rehashed ${label} mutations reject even when fused/reference bytes match`, () => {
    assert.throws(() => verifySkyFirstFusedReadback(...mutate(names.map(name => word(name, at, value)))), error);
  });
}

for (const at of [sky[0] * 8, inactive * 8, tail * 8 + 4]) {
  test(`omission must preserve zero readiness and root poison at byte ${at}`, () => {
    assert.throws(() => verifySkyFirstFusedReadback(...mutate([word('firstFusedOmit-first-ready.bin', at, 7)])), /Omitted fused root/);
    assert.throws(() => verifySkyFirstFusedReadback(...mutate([word('firstFusedOmit-first-roots.bin', at, 0)])), /Omitted fused root/);
  });
}

for (const mode of ['firstFusedOmit', 'firstFusedBadVolume']) {
  test(`rehashed ${mode} colors remain poison across live, inactive and final words`, () => {
    for (const at of [sky[0] * 16, inactive * 16, buffers[`${mode}-colors.bin`].length - 4]) {
      assert.throws(() => verifySkyFirstFusedReadback(...mutate([word(`${mode}-colors.bin`, at, 0)])), /control failed/);
    }
  });
}

test('matching successful/reference color buffers do not waive finite, alpha or inactive-tail checks', () => {
  for (const [at, value, error] of [[sky[0] * 16, 0x7f800000, /Nonfinite live color/],
    [sky[0] * 16 + 12, 0, /coverage alpha/], [inactive * 16, 0, /Inactive color/], [tail * 16 + 12, 0, /Inactive color/]]) {
    assert.throws(() => verifySkyFirstFusedReadback(...mutate(colorNames.map(name => word(name, at, value)))), error);
  }
  assert.throws(() => verifySkyFirstFusedReadback(...mutate(colorNames.map(name => [name, bytes => {
    for (const record of sky) for (let rgb = 0; rgb < 3; rgb++) bytes.writeUInt32LE(0, record * 16 + rgb * 4);
  }]))), /Empty black sky/);
  for (const name of colorNames) assert.throws(() => verifySkyFirstFusedReadback(...mutate([flip(name, sky[0] * 16)])), /color identity|Color bit identity/);
});

test('rehashed reference view directions must retain pinned AIRRAY leaf bits', () => {
  const name = 'candidate-first-requests.bin', at = sky[0] * 64 + 16;
  assert.ok(buffers[name].subarray(at, at + 12).equals(raw.subarray(
    sky[0] * metadata.layout.recordStride + metadata.layout.leafDirectionOffset,
    sky[0] * metadata.layout.recordStride + metadata.layout.leafDirectionOffset + 12)));
  assert.throws(() => verifySkyFirstFusedReadback(...mutate([flip(name, at)])), /direction|request/i);
});

test('rehashed inactive reference requests must retain zero bytes including unused final slots', () => {
  for (const at of [inactive * 64, tail * 64 + 63]) {
    assert.equal(buffers['candidate-first-requests.bin'][at], 0);
    assert.throws(() => verifySkyFirstFusedReadback(...mutate([flip('candidate-first-requests.bin', at)])), /inactive|unused|request/i);
  }
});
