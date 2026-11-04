import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReliefLodAsset, decodeReliefLodAsset, createReliefLodGpuPacket } from '../engine/terrain/relief-lod-asset.mjs';
import { buildReliefLodPyramid } from '../engine/terrain/relief-lod-pyramid.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const source = () => ({ width: 10, height: 8,
  heights: Float32Array.from({ length: 80 }, (_, i) => i === 22 ? 9000 : i === 57 ? -7000 : i / 7) });
const decode = asset => decodeReliefLodAsset(asset.bytes, asset);

test('serialized original-relative fields and envelopes round-trip exactly at every level', async () => {
  const input = source(), levels = buildReliefLodPyramid(input);
  let generation;
  for (let i = 0; i < levels.length; i++) {
    const produced = await createReliefLodAsset(input, { levelIndex: i });
    const decoded = await decode(produced), expected = levels[i];
    generation ??= produced.sourceGeneration;
    assert.equal(produced.sourceGeneration, generation);
    assert.equal(sha(produced.bytes), produced.artifactSha256);
    for (const key of ['width', 'height', 'errorBoundM', 'measuredResidualM', 'roundoffMarginM',
      'boundaryErrorBoundM', 'heightBoundsPaddingM', 'heights', 'cellErrorBoundsM', 'cellHeightBoundsM']) {
      assert.deepEqual(decoded[key], expected[key]);
    }
    const packet = createReliefLodGpuPacket(decoded), header = new DataView(packet.buffer);
    assert.equal(packet.length, 64 + expected.width * expected.height * 4);
    assert.equal(header.getUint32(0, true), 0x444f4c41);
    assert.equal(header.getUint32(24, true), i);
    assert.equal(Buffer.from(packet.subarray(32, 64)).toString('hex'), generation);
    assert.equal(decoded.samplerAbi, 'air-lod-normalized-f32-v1');
    assert.throws(() => createReliefLodGpuPacket({ ...decoded }), /owned/);
  }
});

test('verification snapshots bytes before await and exposes only defensive owned data', async () => {
  const input = source(), pending = createReliefLodAsset(input, { levelIndex: 1 });
  input.heights.fill(NaN);
  const produced = await pending, bytes = produced.bytes;
  const decoding = decodeReliefLodAsset(bytes, produced);
  bytes.fill(0);
  const decoded = await decoding, saved = decoded.heights;
  decoded.heights.fill(NaN); decoded.cellErrorBoundsM.fill(Infinity); decoded.cellHeightBoundsM.fill(NaN);
  produced.bytes.fill(0);
  assert.deepEqual(decoded.heights, saved);
  assert.ok(decoded.cellErrorBoundsM.every(Number.isFinite));
  assert.ok(decoded.cellHeightBoundsM.every(Number.isFinite));
  assert.ok(Object.isFrozen(decoded));
  assert.throws(() => { decoded.width = 1; }, TypeError);
});

test('source generations distinguish signed zero and changed original bytes', async () => {
  const a = { width: 2, height: 2, heights: new Float32Array([0, 1, 2, 3]) };
  const first = await createReliefLodAsset(a);
  a.heights[0] = -0;
  const second = await createReliefLodAsset(a);
  assert.notEqual(first.sourceGeneration, second.sourceGeneration);
  await assert.rejects(decodeReliefLodAsset(first.bytes, { ...first, sourceGeneration: second.sourceGeneration }), /generation/);
});

test('tampering and omitted trusted hashes reject before publication', async () => {
  const produced = await createReliefLodAsset(source(), { levelIndex: 1 });
  const bytes = produced.bytes; bytes[260] ^= 1;
  await assert.rejects(decodeReliefLodAsset(bytes, produced), /integrity/);
  for (const expected of [undefined, {}, { artifactSha256: 'x', sourceGeneration: produced.sourceGeneration },
    { artifactSha256: produced.artifactSha256, sourceGeneration: '' }]) {
    await assert.rejects(decodeReliefLodAsset(produced.bytes, expected));
  }
});

test('even trusted byte hashes cannot admit malformed layout, numbers or envelopes', async () => {
  const produced = await createReliefLodAsset(source(), { levelIndex: 1 });
  for (const change of [
    view => view.setUint32(0, 0, true), view => view.setUint32(4, 2, true),
    view => view.setUint32(12, 99, true), view => view.setUint32(24, 1026, true),
    view => view.setUint32(32, 15, true), view => view.setUint32(36, 0xffffffff, true),
    view => view.setUint32(44, 0xffffffff, true), view => view.setUint32(60, 0, true),
    view => view.setUint32(96, 1, true), view => view.setUint32(168, 1, true),
    view => view.setFloat64(128, NaN, true), view => view.setFloat64(160, 0, true),
    view => view.setFloat32(256, Infinity, true),
    view => view.setFloat64(view.getUint32(44, true), -1, true),
    view => view.setFloat64(view.getUint32(52, true), 1e20, true),
  ]) {
    const bytes = produced.bytes; change(new DataView(bytes.buffer));
    await assert.rejects(decodeReliefLodAsset(bytes, { ...produced, artifactSha256: sha(bytes) }));
  }
});

test('invalid source or exhausted pyramid cannot create an artifact', async () => {
  for (const levelIndex of [-1, 16, 1.5, null, NaN]) {
    await assert.rejects(createReliefLodAsset(source(), { levelIndex }));
  }
  await assert.rejects(createReliefLodAsset({ width: 2, height: 2, heights: new Float32Array(4) }, { levelIndex: 1 }));
  const bad = source(); bad.heights[0] = NaN;
  await assert.rejects(createReliefLodAsset(bad));
});
