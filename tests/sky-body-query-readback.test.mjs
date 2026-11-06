import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { parseExactSolarInputRays } from '../tools/exact-solar-input-rays.mjs';
import { verifySkyQueryReadback } from '../tools/verify-sky-body-query-readback.mjs';

const root = new URL('../docs/evidence/sky-query-gpu-20261106/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('report.json', root)));
const buffers = Object.fromEntries(report.artifacts.map(a => [a.name,
  gunzipSync(readFileSync(new URL(a.name + '.gz', root)), { maxOutputLength: 8 * 1024 * 1024 })]));
const input = parseExactSolarInputRays(gunzipSync(readFileSync(new URL(
  '../docs/evidence/solar-input-records-20261106/solar-input-vulkan-repeat-00.airrays.gz', import.meta.url)),
{ maxOutputLength: 65 * 1024 * 1024 }), {
  captureSha256: '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596',
  stageSha256: '8b1678a710abf8872bed17c81887a941a025733fe1a762a36404c89b8d3a119d',
  expandStageSha256: '3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859',
  tileIndex: 5,
  tile: { x: 256, y: 256, width: 256, height: 256, dynamicOffset: 1280, workgroupsX: 32, workgroupsY: 32 },
  // Immutable retained fixture ABI, independently source-derived in reader tests.
  layout: { recordStride: 384, isSpecularOffset: 0, applyReflectionOffset: 16,
    originOffset: 64, directionOffset: 80, leafDirectionOffset: 224, leafHitDistanceOffset: 240 },
});

test('retained GPU query/readiness artifacts agree with exact post-Expand inputs and all controls', () => {
  const result = verifySkyQueryReadback(report, buffers, input);
  assert.equal(result.valid, true);
  assert.equal(result.comparedSlots, 10174);
  assert.equal(result.positiveChanged, 5087);
  assert.equal(result.rootSha256, 'c5fcc92f96836eb2800e99c6f1a675b3e1c051fa44e4d10acc4a705ee19ec1a2');
});

test('extent/hash failures and semantic mutations fail even when the artifact hash is updated', () => {
  const liveSlot = input.skyRecordIndices[0] * 2;
  for (const [name, offset, value] of [
    ['gather-ready.bin', liveSlot * 4, 8],
    ['badTag-ready.bin', liveSlot * 4, 7],
    ['omitted-roots.bin', liveSlot * 4, 0xbf800000],
    ['towardBody-roots.bin', liveSlot * 4, 0xbf800000],
    ['gather-requests.bin', liveSlot * 32 + 16, 0x7fc00000],
    ['reference-roots.bin', liveSlot * 4, 0],
  ]) {
    const changed = { ...buffers, [name]: Buffer.from(buffers[name]) }, r = structuredClone(report);
    changed[name].writeUInt32LE(value, offset);
    assert.throws(() => verifySkyQueryReadback(r, changed, input), /hash/);
    r.artifacts.find(a => a.name === name).sha256 = createHash('sha256').update(changed[name]).digest('hex');
    assert.throws(() => verifySkyQueryReadback(r, changed, input));
  }
});

test('missing artifacts, unordered input and failed runtime reports are not accepted', () => {
  assert.throws(() => verifySkyQueryReadback({ ...report, ok: false }, buffers, input));
  assert.throws(() => verifySkyQueryReadback({ ...report, errors: ['device loss'] }, buffers, input));
  assert.throws(() => verifySkyQueryReadback({ ...report, artifacts: report.artifacts.slice(1) }, buffers, input));
  assert.throws(() => verifySkyQueryReadback(report, buffers, { ...input, skyRecordIndices: [2, 1] }));
});
