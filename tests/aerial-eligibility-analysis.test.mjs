import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAerialEligibility, analyzeAerialPairSupport } from '../tools/helpers/aerial-eligibility-analysis.mjs';

function fixture(width = 2, height = 2) {
  const metadata = { width, height, fieldWidth: 2 * Math.ceil(width / 2), fieldHeight: Math.ceil(height / 2),
    bytesPerRow: { hit0: 256, hit2: 256, field: 256 } };
  const hit0 = Buffer.alloc(256 * height), hit2 = Buffer.alloc(256 * height), field = Buffer.alloc(256 * metadata.fieldHeight);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    hit0.writeFloatLE(1, y * 256 + x * 16 + 4); hit0.writeFloatLE(100, y * 256 + x * 16 + 12);
  }
  for (let y = 0; y < metadata.fieldHeight; y++) for (let x = 0; x < Math.ceil(width / 2); x++)
    field.writeFloatLE(x * 2 + 1 < width && y * 2 + 1 < height ? 1 : -1, y * 256 + x * 32 + 12);
  return { metadata, hit0, hit2, field };
}
test('original surface gate and actual validity agree without reading padding or stale transfer channels', () => {
  const f = fixture(3, 3), result = analyzeAerialEligibility(f);
  assert.equal(result.counts.total, 4); assert.equal(result.counts.partial, 3);
  assert.equal(result.counts.geometryAccepted, 1); assert.equal(result.counts.actualValid, 1);
});
test('classifies first producer rejection and retains a concrete witness', () => {
  for (const [reason, mutate] of [
    ['noSurface', f => f.hit0.writeFloatLE(-1, 256 + 28)],
    ['ring', f => f.hit2.writeUInt16LE(0x4400, 256 + 12)],
    ['normal', f => f.hit0.writeFloatLE(.99, 256 + 20)],
    ['ambiguousNormal', f => f.hit0.writeFloatLE(.9999, 256 + 20)],
    ['depth', f => f.hit0.writeFloatLE(103, 256 + 28)],
  ]) {
    const f = fixture(); mutate(f); f.field.writeFloatLE(-1, 12);
    const result = analyzeAerialEligibility(f);
    assert.equal(result.counts[reason], 1, reason); assert.ok(result.examples[reason]);
  }
});
test('incomplete snapshots and unexplained valid geometry reject, transport invalidity remains distinct', () => {
  const f = fixture(); f.hit0.writeFloatLE(103, 28);
  assert.throws(() => analyzeAerialEligibility(f), /disagrees/);
  const invalid = fixture(); invalid.field.writeFloatLE(-1, 12);
  assert.equal(analyzeAerialEligibility(invalid).counts.geometryAcceptedButInvalid, 1);
  const truncated = fixture(); truncated.hit0 = truncated.hit0.subarray(0, 20);
  assert.throws(() => analyzeAerialEligibility(truncated));
  const stale = fixture(); stale.field.writeFloatLE(NaN, 12);
  assert.throws(() => analyzeAerialEligibility(stale), /marker/);
});

test('depth rejection distinguishes the absolute cap from the relative bound over every member', () => {
  const f = fixture();
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) f.hit0.writeFloatLE(1000, y * 256 + x * 16 + 12);
  f.hit0.writeFloatLE(1003, 28); f.field.writeFloatLE(-1, 12);
  assert.equal(analyzeAerialEligibility(f).counts.depthCapOnly, 1);
  f.hit0.writeFloatLE(1020, 256 + 28);
  const result = analyzeAerialEligibility(f);
  assert.equal(result.counts.depthCapOnly, 0); assert.equal(result.counts.depthRelativeRejected, 1);
});

test('pair orientation exposes row-depth gradients without weakening any threshold', () => {
  const f = fixture(); f.field.writeFloatLE(-1, 12);
  f.hit0.writeFloatLE(103, 256 + 12); f.hit0.writeFloatLE(103, 256 + 28);
  const rows = analyzeAerialPairSupport(f).results;
  assert.equal(rows.find(r => r.shape === 'quad').valid, 0);
  assert.equal(rows.find(r => r.shape === 'horizontal').validPixels, 4);
  assert.equal(rows.find(r => r.shape === 'vertical').validPixels, 0);
  const odd = analyzeAerialPairSupport(fixture(3, 3)).results;
  assert.equal(odd.find(r => r.shape === 'horizontal').partial, 3);
  assert.equal(odd.find(r => r.shape === 'vertical').partial, 3);
});
