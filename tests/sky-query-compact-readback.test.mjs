import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { verifySkyCompactReadback } from '../tools/verify-sky-query-compact-readback.mjs';

const root = new URL('../docs/evidence/sky-query-compact-20261106/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('report.json', root)));
const buffers = Object.fromEntries(report.artifacts.map(a => [a.name,
  gunzipSync(readFileSync(new URL(a.name + '.gz', root)), { maxOutputLength: 32 * 1024 * 1024 })]));
const input = gunzipSync(readFileSync(new URL('../docs/evidence/solar-input-records-20261106/solar-input-vulkan-repeat-00.airrays.gz', import.meta.url)),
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
const firstSlot = buffers['compact-first-map.bin'].readUInt32LE(sky[0] * 4) - 1;
const volumeBase = buffers['compact-volume-map.bin'].readUInt32LE(sky[0] * 4) - 1;
const live = new Set(sky);
const inactive = Array.from({ length: report.records }, (_, i) => i).find(i => !live.has(i));
function mutate(changes) {
  const r = structuredClone(report), b = { ...buffers };
  for (const [name, edit] of changes) {
    b[name] = Buffer.from(b[name]);
    edit(b[name]);
    r.artifacts.find(a => a.name === name).sha256 = createHash('sha256').update(b[name]).digest('hex');
  }
  return [r, b, input];
}
const word = (name, offset, value) => [name, b => b.writeUInt32LE(value, offset)];
const flip = (name, offset) => [name, b => { b[offset] ^= 1; }];

test('all 52 retained compact artifacts pass independent maps, requests, roots, arguments and color checks', () => {
  const result = verifySkyCompactReadback(report, buffers, input);
  assert.equal(result.valid, true);
  assert.equal(result.records, 65536);
  assert.equal(result.skyRecords, 5087);
  assert.equal(result.firstQueries, 5088);
  assert.equal(result.volumeQueries, 61044);
  assert.equal(result.firstWorkgroups, 80);
  assert.equal(result.volumeWorkgroups, 954);
  assert.equal(result.artifacts, 52);
  assert.equal(result.colorSummary.positiveRgb, 15261);
  assert.equal(result.colorSummary.colorSha256, '02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d');
  assert.equal(result.performanceAccepted, false);
  assert.equal(result.fullSceneAccepted, false);
});

test('reported success and summary counts cannot substitute for binary evidence or pinned input', () => {
  const r = { ...report, skyRecords: 0, mismatchedWords: 123, positiveComponents: 0 };
  assert.equal(verifySkyCompactReadback(r, buffers, input).skyRecords, 5087);
  for (const change of [{ records: 0 }, { records: 65537 }, { records: 1.5 }, { records: 65535 },
    { ok: false }, { errors: ['validation error'] }, { performanceAccepted: true }, { fullSceneAccepted: true }]) {
    assert.throws(() => verifySkyCompactReadback({ ...report, ...change }, buffers, input));
  }
  const changed = Buffer.from(input);
  changed[changed.length - 1] ^= 1;
  assert.throws(() => verifySkyCompactReadback(report, buffers, changed), /Pinned AIRRAY/);
  assert.throws(() => verifySkyCompactReadback(report, buffers, { skyRecordIndices: sky }), /Pinned AIRRAY/);
});

test('manifest rejects missing, duplicate, foreign, mis-sized and corrupt artifacts', () => {
  for (const edit of [
    r => r.artifacts.pop(),
    r => { r.artifacts[0] = r.artifacts[1]; },
    r => { r.artifacts[0].name = '../foreign.bin'; },
    r => { r.artifacts[0].bytes--; },
    r => { r.artifacts[0].sha256 = '0'.repeat(64); },
  ]) {
    const r = structuredClone(report);
    edit(r);
    assert.throws(() => verifySkyCompactReadback(r, buffers, input), /manifest|hash\/extent/);
  }
  const name = 'compact-first-map.bin';
  assert.throws(() => verifySkyCompactReadback(report, { ...buffers, [name]: undefined }, input), /hash\/extent/);
  const [r, b] = mutate([[name, bytes => bytes.fill(0)]]);
  b[name] = b[name].subarray(4);
  r.artifacts.find(a => a.name === name).bytes -= 4;
  r.artifacts.find(a => a.name === name).sha256 = createHash('sha256').update(b[name]).digest('hex');
  assert.throws(() => verifySkyCompactReadback(r, b, input), /hash\/extent/);
});

for (const [label, change, error] of [
  ['duplicate first map', word('compact-first-map.bin', sky[1] * 4, firstSlot + 1), /Duplicate\/out-of-range first map/],
  ['reserved Sun map', word('compact-first-map.bin', sky[0] * 4, 1), /reserved Sun/],
  ['missing first map', word('compact-first-map.bin', sky[0] * 4, 0), /first map/],
  ['inactive first map', word('compact-first-map.bin', inactive * 4, 2), /Inactive compact map/],
  ['duplicate volume block', word('compact-volume-map.bin', sky[1] * 4, volumeBase + 1), /Duplicate\/overlapping/],
  ['unaligned volume block', word('compact-volume-map.bin', sky[0] * 4, volumeBase + 2), /bounds\/alignment/],
  ['volume block beyond live range', word('compact-volume-map.bin', sky[0] * 4, 61045), /bounds\/alignment/],
  ['inactive volume map', word('compact-volume-map.bin', inactive * 4, 1), /Inactive compact map/],
  ['first root bit', flip('compact-first-results.bin', firstSlot * 4), /First root bits/],
  ['Sun root bit', flip('compact-first-results.bin', 0), /First root bits/],
  ['first request bit', flip('compact-first-requests.bin', firstSlot * 32), /First request bits/],
  ['Sun request bit', flip('compact-first-requests.bin', 0), /First request bits/],
  ['first ready tag', word('compact-first-ready.bin', firstSlot * 4, 9), /first ready/],
  ['first ready tail', word('compact-first-ready.bin', 5088 * 4, 7), /first ready/],
  ['first root tail', word('compact-first-results.bin', 5088 * 4, 0), /first result tail/],
  ['first request tail', flip('compact-first-requests.bin', 5088 * 32), /first unused requests/],
  ['volume ready tag', word('compact-volume-ready.bin', volumeBase * 4, 7), /volume ready/],
  ['volume ready tail', word('compact-volume-ready.bin', 61044 * 4, 9), /volume ready/],
  ['volume nonfinite root', word('compact-volume-results.bin', volumeBase * 4, 0x7fc0a111), /volume live finite/],
  ['volume root tail', word('compact-volume-results.bin', 61044 * 4, 0), /volume result tail/],
  ['volume nonfinite origin', word('compact-volume-requests.bin', volumeBase * 32, 0x7f800000), /volume finite request/],
  ['volume Sun direction bit', flip('compact-volume-requests.bin', volumeBase * 32 + 16), /Volume Sun direction bits/],
  ['volume request tail', flip('compact-volume-requests.bin', 61044 * 32), /volume unused requests/],
]) {
  test(`updated artifact hash cannot hide ${label}`, () => {
    assert.throws(() => verifySkyCompactReadback(...mutate([change])), error);
  });
}

for (const mode of ['compact', 'compactOmit', 'compactBadVolume', 'compactNoFinalize', 'compactOverflow']) {
  for (const stage of ['first', 'volume']) {
    test(`rehashed ${mode} ${stage} counter and indirect mutations are rejected`, () => {
      for (const field of ['counter', 'indirect']) {
        assert.throws(() => verifySkyCompactReadback(...mutate([flip(`${mode}-${stage}-${field}.bin`, 0)])), /Counter\/indirect|Derived compact/);
      }
    });
  }
}

for (const mode of ['compactOmit', 'compactBadVolume', 'compactNoFinalize', 'compactOverflow']) {
  test(`rehashed ${mode} control color must remain poison everywhere`, () => {
    assert.throws(() => verifySkyCompactReadback(...mutate([word(`${mode}-colors.bin`, sky[0] * 16, 0)])),
      /control|Control/);
  });
}

test('overflow, padding and all indirect components are checked rather than just dispatch X', () => {
  for (const [name, offsets] of [
    ['compact-first-counter.bin', [4, 8, 12]],
    ['compact-volume-counter.bin', [4, 8, 12]],
    ['compact-first-indirect.bin', [4, 8, 12]],
    ['compact-volume-indirect.bin', [4, 8, 12]],
    ['compactOverflow-first-counter.bin', [4]],
    ['compactNoFinalize-first-indirect.bin', [4, 8, 12]],
  ]) {
    for (const offset of offsets) {
      assert.throws(() => verifySkyCompactReadback(...mutate([flip(name, offset)])), /Counter\/indirect/);
    }
  }
});

test('matching reference and compact hashes cannot hide nonfinite, alpha, inactive or all-black colors', () => {
  const colorNames = ['reference-colors.bin', 'compact-colors.bin'];
  for (const [offset, value, error] of [[sky[0] * 16, 0x7f800000, /Nonfinite live color/],
    [sky[0] * 16 + 12, 0, /coverage alpha/], [inactive * 16, 0, /Inactive color/]]) {
    assert.throws(() => verifySkyCompactReadback(...mutate(colorNames.map(name => word(name, offset, value)))), error);
  }
  const changes = colorNames.map(name => [name, bytes => {
    for (const record of sky) for (let component = 0; component < 3; component++) bytes.writeUInt32LE(0, record * 16 + component * 4);
  }]);
  assert.throws(() => verifySkyCompactReadback(...mutate(changes)), /Empty black sky/);
  const oneBlack = colorNames.map(name => [name, bytes => {
    for (let component = 0; component < 3; component++) bytes.writeUInt32LE(0, sky[0] * 16 + component * 4);
  }]);
  assert.throws(() => verifySkyCompactReadback(...mutate(oneBlack)), /no positive RGB/);
  assert.throws(() => verifySkyCompactReadback(...mutate([flip('compact-colors.bin', sky[0] * 16)])), /Color bit identity/);
});
