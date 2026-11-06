import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseExactSolarInputRays, solarRecordLayout } from '../tools/exact-solar-input-rays.mjs';
import { parseExactReliefRays } from '../tools/exact-relief-rays.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const loaded = await loadRayTransport('specular'), builder = loaded.window.EngineGlassTransportBuilder;
const graph = loaded.manifest.buildSpecularTransportWGSL(loaded.ray,
  { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false });
const source = graph.files['specular-prepare.wgsl'];
const layout = solarRecordLayout(builder, source);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = { captureSha256: 'a'.repeat(64), stageSha256: sha(source), expandStageSha256: 'b'.repeat(64),
  tileIndex: 0, layout,
  tile: { x: 17, y: 29, width: 6, height: 1, dynamicOffset: 0, workgroupsX: 1, workgroupsY: 1 } };
function fixture() {
  const payload = Buffer.alloc(6 * 384);
  for (let i = 0; i < 6; i++) {
    payload.writeFloatLE(0.5, i * 384 + layout.isSpecularOffset);
    payload.writeFloatLE(0.5, i * 384 + layout.applyReflectionOffset);
    payload.writeFloatLE(-0, i * 384 + layout.leafDirectionOffset);
    payload.writeFloatLE(1, i * 384 + layout.leafDirectionOffset + 4);
    payload.writeFloatLE([-1, -0, 0, 1, -1, -1][i], i * 384 + layout.leafHitDistanceOffset);
  }
  payload.writeFloatLE(0.49999997, 4 * 384 + layout.isSpecularOffset);
  payload.writeFloatLE(-1, 5 * 384 + layout.applyReflectionOffset);
  // Inactive leaves need not have been written by Expand.
  payload.writeFloatLE(NaN, 4 * 384 + layout.leafDirectionOffset);
  return { payload, meta: { schemaVersion: 1, kind: 'exact-specular-solar-input-records', ...structuredClone(expected),
    backend: 'vulkan', repeat: 0, phase: 'solar-input', dispatchStages: 2,
    payloadBytes: payload.length, payloadSha256: sha(payload), qualityAccepted: false, performanceAccepted: false } };
}
function encode(f, refresh = false) {
  if (refresh) f.meta.payloadSha256 = sha(f.payload);
  const json = Buffer.from(JSON.stringify(f.meta)), header = Buffer.alloc(16);
  header.write('AIRRAY01'); header.writeUInt32LE(json.length, 8); header.writeUInt32LE(f.payload.length, 12);
  return Buffer.concat([header, json, f.payload]);
}

test('source-derived nested layout follows actual members, not canonical-looking decoys', () => {
  assert.deepEqual(layout, { recordStride: 384, isSpecularOffset: 0, applyReflectionOffset: 16,
    originOffset: 64, directionOffset: 80, leafDirectionOffset: 224, leafHitDistanceOffset: 240 });
  const changed = source.replace(/\bSpecularContinuationLeaf\b/g, 'ActualLeaf').replace(/\bHit\b/g, 'ActualHit');
  const decoys = '\nstruct SpecularContinuationLeaf { rd:vec3f, hit:Hit, }\nstruct Hit { t:f32, }';
  // The reused base reader requires canonical struct types; aliases fail closed.
  assert.throws(() => solarRecordLayout(builder, changed + decoys));
  assert.deepEqual(solarRecordLayout(builder, source + '\nstruct DecoyLeaf { rd:vec3f, hit:Hit, }'), layout);
  // Swap equal-sized nested fields so the record remains 384 bytes.
  const swapped = source.replace(/(\br[od]): vec3f/g, (_, name) => `${name === 'ro' ? 'rd' : 'ro'}: vec3f`);
  assert.equal(solarRecordLayout(builder, swapped).leafDirectionOffset, layout.leafDirectionOffset - 16);
  const mutateLeaf = (from, to) => source.replace(/struct SpecularContinuationLeaf\s*\{[^}]*\}/,
    body => body.replace(from, to));
  for (const drift of [mutateLeaf('rd: vec3f', 'rd: vec4f'),
    source.replace(/struct Hit\s*\{[^}]*\}/, body => body.replace('t: f32', 't: vec2f')),
    source.replace(/leaf: SpecularContinuationLeaf/, 'leaf: vec4f'),
    source + '\nstruct Hit { t:f32, }', mutateLeaf('hit: Hit', 'hit: vec4f')]) {
    assert.notEqual(drift, source, 'Mutation must affect actual source');
    assert.throws(() => solarRecordLayout(builder, drift));
  }
  assert.deepEqual(solarRecordLayout(builder, source + '\n/* struct Hit { /* nested */ t:f32, } */'), layout);
});

test('dry comparisons, ordered indices, exact bits, payload ownership and diagnostic status', () => {
  const bytes = encode(fixture()), before = Buffer.from(bytes), parsed = parseExactSolarInputRays(bytes, expected);
  assert.deepEqual(bytes, before);
  assert.deepEqual(parsed.skyRecordIndices, [0]);
  assert.equal(parsed.summary.records, 6);
  assert.equal(parsed.summary.activeRecords, 4);
  assert.equal(parsed.summary.skyRecords, 1);
  assert.equal(parsed.summary.nonfinite, 0);
  assert.equal(parsed.summary.qualityAccepted, false);
  assert.equal(parsed.summary.performanceAccepted, false);
  assert.equal(parsed.summary.checkedOutputExact, null);
  assert.deepEqual(parsed.rawRecords, fixture().payload);
  assert.ok(Object.is(parsed.rawRecords.readFloatLE(layout.leafDirectionOffset), -0));
  bytes.fill(0);
  assert.deepEqual(parsed.rawRecords, fixture().payload);
  const f = fixture();
  f.meta.checkedOutput = { outputSha256: 'c'.repeat(64), mismatchedHalfWords: 460, nonfiniteHalfWords: 0, exact: false };
  assert.equal(parseExactSolarInputRays(encode(f), expected).summary.checkedOutputExact, false);
  f.meta.checkedOutput.exact = true;
  assert.throws(() => parseExactSolarInputRays(encode(f), expected), /Checked output/);
  f.meta.checkedOutput.mismatchedHalfWords = 0;
  assert.equal(parseExactSolarInputRays(encode(f), expected).summary.checkedOutputExact, true);
  f.meta.checkedOutput.nonfiniteHalfWords = 1;
  assert.throws(() => parseExactSolarInputRays(encode(f), expected), /Checked output/);
});

test('framing and byte budgets fail closed before metadata or payload reads', () => {
  const bytes = encode(fixture());
  for (const bad of [Buffer.alloc(0), new Uint8Array(bytes), bytes.subarray(1), bytes.subarray(0, -1),
    Buffer.concat([bytes, Buffer.alloc(1)])]) assert.throws(() => parseExactSolarInputRays(bad, expected));
  for (const [offset, size] of [[8, 0], [8, 1024 * 1024 + 1], [12, 64 * 1024 * 1024 + 1]]) {
    const bad = Buffer.from(bytes); bad.writeUInt32LE(size, offset);
    assert.throws(() => parseExactSolarInputRays(bad, expected), /extent/);
  }
  const badMagic = Buffer.from(bytes); badMagic[0] |= 0x80;
  assert.throws(() => parseExactSolarInputRays(badMagic, expected), /framing/);
  const badUtf8 = Buffer.from(bytes); badUtf8[17] = 0xff;
  assert.throws(() => parseExactSolarInputRays(badUtf8, expected), /encoded data/);
  const badJson = Buffer.from(bytes); badJson[16] = 0;
  assert.throws(() => parseExactSolarInputRays(badJson, expected), SyntaxError);
});

test('source hashes, export identity, backend, repeat and acceptance labels are mandatory', () => {
  for (const [key, value] of [['captureSha256', 'c'.repeat(64)], ['stageSha256', 'c'.repeat(64)],
    ['expandStageSha256', 'c'.repeat(64)], ['kind', 'exact-specular-prepare-records'], ['schemaVersion', 2],
    ['phase', 'prepare'], ['dispatchStages', 1], ['backend', 'metal'], ['repeat', -1], ['repeat', 32],
    ['repeat', 0.5], ['tileIndex', -1], ['tileIndex', 4096], ['tileIndex', 1],
    ['qualityAccepted', true], ['qualityAccepted', undefined], ['performanceAccepted', true],
    ['performanceAccepted', undefined]]) {
    const f = fixture(); f.meta[key] = value;
    assert.throws(() => parseExactSolarInputRays(encode(f), expected), /provenance/, key);
  }
  const bytes = encode(fixture());
  for (const bad of [undefined, {}, ...['captureSha256', 'stageSha256', 'expandStageSha256'].map(k =>
    ({ ...expected, [k]: 'A'.repeat(64) }))]) assert.throws(() => parseExactSolarInputRays(bytes, bad), /provenance/);
  const f = fixture(); f.meta.backend = 'dx12'; f.meta.repeat = 31;
  assert.equal(parseExactSolarInputRays(encode(f), expected).metadata.backend, 'dx12');
  assert.throws(() => parseExactReliefRays(bytes, expected), /provenance/);
});

test('ABI matching, scalar/vector alignment, range and nonoverlap reject even with matching expectations', () => {
  for (const key of Object.keys(layout)) {
    const f = fixture(); f.meta.layout[key]++;
    assert.throws(() => parseExactSolarInputRays(encode(f), expected), /ABI/);
  }
  for (const key of Object.keys(layout).filter(k => k !== 'recordStride')) {
    for (const value of [-4, 1, 384, key === 'isSpecularOffset' ? 16 : 0]) {
      const f = fixture(), e = structuredClone(expected);
      f.meta.layout[key] = e.layout[key] = value;
      assert.throws(() => parseExactSolarInputRays(encode(f), e), /field ranges/);
    }
  }
  const f = fixture(), e = structuredClone(expected);
  f.meta.layout.leafDirectionOffset = e.layout.leafDirectionOffset = 228;
  assert.throws(() => parseExactSolarInputRays(encode(f), e), /field ranges/);
});

test('tile bounds, dynamic alignment, workgroups and exact payload integrity are checked', () => {
  for (const [key, value] of [['x', -1], ['x', 0xffffffff], ['y', 0x100000000], ['width', 0],
    ['width', 65537], ['height', 0], ['dynamicOffset', 1], ['workgroupsX', 0], ['workgroupsY', -1]]) {
    const f = fixture(), e = structuredClone(expected); f.meta.tile[key] = e.tile[key] = value;
    assert.throws(() => parseExactSolarInputRays(encode(f), e), /integrity/, key);
  }
  for (const mutate of [f => f.meta.tile.x++, f => f.meta.payloadBytes++,
    f => f.meta.payloadSha256 = '0'.repeat(64), f => f.payload[0] ^= 1]) {
    const f = fixture(); mutate(f);
    assert.throws(() => parseExactSolarInputRays(encode(f), expected), /integrity/);
  }
});

test('all flags and every active leaf component must be finite, including non-sky leaves', () => {
  for (const offset of [layout.isSpecularOffset, layout.applyReflectionOffset,
    5 * 384 + layout.isSpecularOffset, ...[0, 4, 8].map(n => layout.leafDirectionOffset + n),
    layout.leafHitDistanceOffset, 384 + layout.leafHitDistanceOffset, 384 + layout.leafDirectionOffset]) {
    for (const value of [NaN, Infinity, -Infinity]) {
      const f = fixture(); f.payload.writeFloatLE(value, offset);
      assert.throws(() => parseExactSolarInputRays(encode(f, true), expected), /Nonfinite/);
    }
  }
  const f = fixture();
  f.payload.writeFloatLE(-1.401298464324817e-45, layout.leafHitDistanceOffset + 384);
  assert.deepEqual(parseExactSolarInputRays(encode(f, true), expected).skyRecordIndices, [0, 1]);
});

test('retained actual Vulkan export passes pinned hashes, layout and documented counts offline', () => {
  const bytes = gunzipSync(readFileSync(new URL('../docs/evidence/solar-input-records-20261106/solar-input-vulkan-repeat-00.airrays.gz', import.meta.url)),
    { maxOutputLength: 65 * 1024 * 1024 });
  assert.equal(sha(bytes), '4e2c15f51d2237ca0684ba7211e7a4af5b3ee918c2bbe738a65c7995b1434675');
  const parsed = parseExactSolarInputRays(bytes, {
    captureSha256: '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596',
    stageSha256: '8b1678a710abf8872bed17c81887a941a025733fe1a762a36404c89b8d3a119d',
    expandStageSha256: '3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859',
    tileIndex: 5, layout,
    tile: { x: 256, y: 256, width: 256, height: 256, dynamicOffset: 1280, workgroupsX: 32, workgroupsY: 32 },
  });
  assert.equal(parsed.rawRecords.length, 25165824);
  assert.equal(parsed.summary.payloadSha256, '5b744f29506b276b8b37dc53ccacff11583d10718a3ead089beb2745a74e026b');
  assert.equal(parsed.summary.records, 65536);
  assert.equal(parsed.summary.activeRecords, 11463);
  assert.equal(parsed.summary.skyRecords, 5087);
  assert.equal(parsed.summary.nonfinite, 0);
  assert.equal(parsed.summary.checkedOutputExact, false);
  assert.equal(parsed.metadata.checkedOutput.mismatchedHalfWords, 460);
  assert.ok(parsed.skyRecordIndices.every((v, i, a) => i === 0 || v > a[i - 1]));
});
