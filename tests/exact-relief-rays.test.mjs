import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseExactReliefRays, rayRecordLayout } from '../tools/exact-relief-rays.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const loaded = await loadRayTransport('specular'), builder = loaded.window.EngineGlassTransportBuilder;
const graph = loaded.manifest.buildSpecularTransportWGSL(loaded.ray,
  { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false });
const source = graph.files['specular-prepare.wgsl'];
const layout = { recordStride: 384, isSpecularOffset: 0, applyReflectionOffset: 16, originOffset: 64, directionOffset: 80 };
const expected = { captureSha256: 'a'.repeat(64), stageSha256: 'b'.repeat(64), tileIndex: 0, layout,
  tile: { x: 17, y: 29, width: 2, height: 1, dynamicOffset: 0, workgroupsX: 1, workgroupsY: 1 } };
const sha = b => createHash('sha256').update(b).digest('hex');
function fixture() {
  const payload = Buffer.alloc(768);
  payload.writeFloatLE(1, 0); payload.writeFloatLE(1, 16);
  [1, -0, 2].forEach((v, i) => payload.writeFloatLE(v, 64 + i * 4));
  payload.writeFloatLE(1, 84);
  return { payload, meta: { schemaVersion: 1, kind: 'exact-specular-prepare-records', ...structuredClone(expected),
    backend: 'vulkan', repeat: 0, payloadBytes: payload.length, performanceAccepted: false,
    phase: 'separate restored-input Prepare submission after checked output', payloadSha256: sha(payload) } };
}
function encode({ meta, payload }, refreshHash = false) {
  if (refreshHash) meta.payloadSha256 = sha(payload);
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(16);
  header.write('AIRRAY01'); header.writeUInt32LE(json.length, 8); header.writeUInt32LE(payload.length, 12);
  return Buffer.concat([header, json, payload]);
}

test('actual captured-style nested ABI is derived and rejects ambiguity/type drift', () => {
  assert.deepEqual(rayRecordLayout(builder, source), layout);
  for (const drift of [source.replace('reflOrigin: vec3f', 'reflOrigin: vec2f'),
    source + '\nstruct Hit { x:f32, }', source.replace('SpecularCompactPixel {', 'OtherRecord {')]) {
    assert.throws(() => rayRecordLayout(builder, drift));
  }
  assert.deepEqual(rayRecordLayout(builder, source + '\n/* struct Hit { /* nested */ fake:f32, } */'), layout);
});

test('exact f32 bits, negative zero, pixel coordinates, inactive records and source provenance', () => {
  const f = fixture(), bytes = encode(f), before = Buffer.from(bytes), parsed = parseExactReliefRays(bytes, expected);
  assert.deepEqual(bytes, before);
  assert.equal(parsed.rays.length, 1);
  assert.deepEqual(parsed.rays[0].pixel, [17, 29]);
  assert.deepEqual(parsed.rays[0].direction, [0, 1, 0]);
  assert.ok(Object.is(parsed.rays[0].origin[1], -0));
  assert.equal(parsed.summary.records, 2); assert.equal(parsed.summary.activeRays, 1);
  assert.deepEqual(parsed.summary.directionLength, [1, 1]);
  const address = Buffer.alloc(8); address.writeUInt32LE(17); address.writeUInt32LE(29, 4);
  assert.equal(parsed.summary.exactRaySha256, sha(Buffer.concat([address, f.payload.subarray(64, 76), f.payload.subarray(80, 92)])));
  const wrong = { ...expected, stageSha256: 'c'.repeat(64) };
  assert.throws(() => parseExactReliefRays(bytes, wrong), /provenance/);
  const status = fixture();
  status.meta.checkedOutput = { outputSha256: 'c'.repeat(64), mismatchedHalfWords: 460, nonfiniteHalfWords: 0, exact: false };
  assert.equal(parseExactReliefRays(encode(status), expected).summary.checkedOutputExact, false);
  status.meta.checkedOutput.exact = true;
  assert.throws(() => parseExactReliefRays(encode(status), expected), /Checked output status/);
});

test('framing, extents, source/tile/ABI hashes and diagnostic labeling fail closed', () => {
  const bytes = encode(fixture());
  for (const bad of [Buffer.alloc(0), new Uint8Array(bytes), bytes.subarray(1), bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.alloc(1)])]) {
    assert.throws(() => parseExactReliefRays(bad, expected));
  }
  for (const mutate of [f => f.meta.captureSha256 = '0'.repeat(64), f => f.meta.tileIndex = -1,
    f => f.meta.tile.x++, f => f.meta.layout.originOffset += 4, f => f.meta.payloadSha256 = '0'.repeat(64),
    f => f.meta.phase = 'claimed original graph', f => f.meta.performanceAccepted = true,
    f => f.meta.qualityAccepted = true,
    f => f.meta.repeat = 32, f => f.meta.backend = 'unknown']) {
    const f = fixture(); mutate(f); assert.throws(() => parseExactReliefRays(encode(f), expected));
  }
  assert.throws(() => parseExactReliefRays(bytes, undefined), /provenance/);
});

test('mutated payload, nonfinite flags/active vectors and degenerate directions reject', () => {
  const f = fixture(); f.payload[3] ^= 1;
  assert.throws(() => parseExactReliefRays(encode(f), expected), /integrity/);
  for (const [offset, value] of [[0, NaN], [16, Infinity], [64, NaN], [84, 0]]) {
    const f = fixture(); f.payload.writeFloatLE(value, offset);
    assert.throws(() => parseExactReliefRays(encode(f, true), expected), /Nonfinite|Degenerate/);
  }
});

test('field overlap/ranges reject even if supplied expected metadata agrees', () => {
  for (const offset of [0, -4, 380, 65]) {
    const f = fixture(); f.meta.layout.originOffset = offset;
    const expect = structuredClone(expected); expect.layout.originOffset = offset;
    assert.throws(() => parseExactReliefRays(encode(f), expect), /field ranges/);
  }
});
