import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyBodyQueryReadback } from '../tools/verify-body-query-readback.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function fixture() {
  const buffers = { 'queries.bin': Buffer.alloc(64), 'ray-indices.bin': Buffer.alloc(8),
    'queued-roots.bin': Buffer.alloc(8), 'reference-roots.bin': Buffer.alloc(3 * 12 * 4),
    'changed-roots.bin': Buffer.alloc(8), 'omitted-roots.bin': Buffer.alloc(8) };
  buffers['ray-indices.bin'].writeUInt32LE(2, 4);
  for (let i = 0; i < 36; i++) buffers['reference-roots.bin'].writeUInt32LE(0x7fc0a111, i * 4);
  for (let i = 0; i < 3; i++) buffers['reference-roots.bin'].writeFloatLE(-2, i * 4);
  buffers['queued-roots.bin'].writeFloatLE(2.5, 0); buffers['queued-roots.bin'].writeFloatLE(-1, 4);
  buffers['reference-roots.bin'].writeFloatLE(2.5, 0); buffers['reference-roots.bin'].writeFloatLE(-1, 8);
  for (let i = 0; i < 2; i++) {
    buffers['changed-roots.bin'].writeFloatLE(-1, i * 4);
    buffers['omitted-roots.bin'].writeUInt32LE(0x7fc0a111, i * 4);
  }
  const record = { ok: true, errors: [], queryCount: 2, referenceRecords: 3,
    artifacts: Object.entries(buffers).map(([name, bytes]) => ({ name, bytes: bytes.length, sha256: sha(bytes) })) };
  return { buffers, record };
}
function rehash(f) { for (const a of f.record.artifacts) a.sha256 = sha(f.buffers[a.name]); }
test('independently maps raw record indices and checks inactive/tail poison', () => {
  const f = fixture(), result = verifyBodyQueryReadback(f.record, f.buffers);
  assert.equal(result.valid, true); assert.equal(result.positive, 1);
  assert.equal(result.referenceBoundsErrors, 0); assert.equal(result.actualSHA256, result.selectedReferenceSHA256);
});
test('extent, digest, manifest and index failures reject rather than trusting summary', () => {
  for (const change of [f => f.record.queryCount = 0, f => f.record.artifacts.pop(),
    f => f.buffers['queued-roots.bin'][0] ^= 1, f => f.record.artifacts[0].name = '../outside.bin',
    f => f.buffers['ray-indices.bin'].writeUInt32LE(0, 4)]) {
    const f = fixture(); change(f); if (f.buffers['ray-indices.bin'].readUInt32LE(4) === 0) rehash(f);
    assert.throws(() => verifyBodyQueryReadback(f.record, f.buffers));
  }
});
test('numeric, negative-control, inactive and tail corruption cannot pass with new valid hashes', () => {
  for (const change of [f => f.buffers['queued-roots.bin'].writeFloatLE(3, 0),
    f => f.buffers['queued-roots.bin'].writeFloatLE(NaN, 0),
    f => f.buffers['changed-roots.bin'].writeFloatLE(1, 0),
    f => f.buffers['omitted-roots.bin'].writeUInt32LE(0, 0),
    f => f.buffers['reference-roots.bin'].writeFloatLE(-1, 4),
    f => f.buffers['reference-roots.bin'].writeUInt32LE(0, 12),
    f => f.record.ok = false, f => f.record.errors = '']) {
    const f = fixture(); change(f); rehash(f);
    assert.equal(verifyBodyQueryReadback(f.record, f.buffers).valid, false);
  }
});
