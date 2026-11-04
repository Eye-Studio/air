import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { createReliefLodAsset, decodeReliefLodAsset, createReliefLodGpuPacket } from '../engine/terrain/relief-lod-asset.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const source = () => ({ width: 5, height: 5,
  heights: Float32Array.from({ length: 25 }, (_, i) => i === 6 ? 8000 : i) });
const decode = asset => decodeReliefLodAsset(asset.bytes, asset);
const authenticated = (asset, bytes) => ({
  sourceGeneration: asset.sourceGeneration, artifactSha256: sha(bytes),
});

test('decoder copies offset Uint8Array views before verification', async () => {
  const asset = await createReliefLodAsset(source());
  const transport = new Uint8Array(asset.bytes.length + 32).fill(0xa5);
  transport.set(asset.bytes, 13);
  const pending = decodeReliefLodAsset(transport.subarray(13, 13 + asset.bytes.length), asset);
  transport.fill(0);
  assert.deepEqual((await pending).heights, source().heights);
});

test('Buffer input must snapshot caller bytes before await', async () => {
  const asset = await createReliefLodAsset({ width: 2, height: 2,
    heights: new Float32Array([1, 2, 3, 4]) });
  const input = Buffer.alloc(asset.bytes.length);
  input.set(asset.bytes);
  const pending = decodeReliefLodAsset(input, asset);
  input.writeFloatLE(2, 256); // Still inside the existing envelope; hash was already captured.
  const decoded = await pending;
  assert.equal(decoded.heights[0], 1, 'published data must match authenticated pre-await bytes');
});

test('offset Buffer input must parse the authenticated view, not its backing prefix', async () => {
  const asset = await createReliefLodAsset(source());
  const backing = Buffer.alloc(asset.bytes.length + 32, 0xa5);
  const input = backing.subarray(16, 16 + asset.bytes.length);
  input.set(asset.bytes);
  assert.deepEqual((await decodeReliefLodAsset(input, asset)).heights, source().heights);
});

test('authenticated malformed metadata, padding and finite lanes reject', async t => {
  const asset = await createReliefLodAsset(source(), { levelIndex: 1 });
  const cases = [
    ['header length', v => v.setUint32(8, 128, true)],
    ['source width', v => v.setUint32(16, 1, true)],
    ['source height', v => v.setUint32(20, 1026, true)],
    ['height count', v => v.setUint32(40, 8, true)],
    ['cell count', v => v.setUint32(48, 5, true)],
    ['range offset overlap', v => v.setUint32(52, v.getUint32(44, true), true)],
    ['range count', v => v.setUint32(56, 0xffffffff, true)],
    ['alignment padding', v => v.setUint8(256 + v.getUint32(40, true) * 4, 1)],
    ['generation bytes', v => v.setUint8(64, v.getUint8(64) ^ 1)],
    ['height NaN', v => v.setFloat32(256, NaN, true)],
    ['error NaN', v => v.setFloat64(v.getUint32(44, true), NaN, true)],
    ['error infinity', v => v.setFloat64(v.getUint32(44, true), Infinity, true)],
    ['error exceeds global', v => v.setFloat64(v.getUint32(44, true), v.getFloat64(128, true) + 1, true)],
    ['range NaN', v => v.setFloat64(v.getUint32(52, true), NaN, true)],
    ['range infinity', v => v.setFloat64(v.getUint32(52, true) + 8, Infinity, true)],
    ['reversed range', v => v.setFloat64(v.getUint32(52, true), v.getFloat64(v.getUint32(52, true) + 8, true) + 1, true)],
    ['residual exceeds global', v => v.setFloat64(136, v.getFloat64(128, true) + 1, true)],
    ['boundary exceeds global', v => v.setFloat64(152, v.getFloat64(128, true) + 1, true)],
  ];
  for (const offset of [128, 136, 144, 152, 160]) {
    for (const value of [NaN, Infinity, -1]) {
      cases.push([`stat ${offset} ${value}`, v => v.setFloat64(offset, value, true)]);
    }
  }
  for (const [name, mutate] of cases) await t.test(name, async () => {
    const bytes = asset.bytes;
    mutate(new DataView(bytes.buffer));
    await assert.rejects(decodeReliefLodAsset(bytes, authenticated(asset, bytes)));
  });
});

test('authenticated trailing/truncated payloads and exhausted levels reject', async () => {
  const asset = await createReliefLodAsset({ width: 2, height: 2, heights: new Float32Array(4) });
  const exhausted = asset.bytes;
  new DataView(exhausted.buffer).setUint32(32, 1, true);
  for (const bytes of [asset.bytes.slice(0, -1), new Uint8Array([...asset.bytes, 0]), exhausted]) {
    await assert.rejects(decodeReliefLodAsset(bytes, authenticated(asset, bytes)));
  }
});

test('owned packets remain independent across mutations and source generations', async () => {
  const input = source();
  const first = await decode(await createReliefLodAsset(input));
  const before = createReliefLodGpuPacket(first);
  input.heights.fill(-5);
  const second = await decode(await createReliefLodAsset(input));
  assert.notEqual(first.sourceGeneration, second.sourceGeneration);
  first.heights.fill(NaN);
  first.cellErrorBoundsM.fill(Infinity);
  first.cellHeightBoundsM.fill(NaN);
  createReliefLodGpuPacket(first).fill(0);
  assert.deepEqual(createReliefLodGpuPacket(first), before);
  for (const impostor of [{ ...first }, Object.create(first), new Proxy(first, {})]) {
    assert.throws(() => createReliefLodGpuPacket(impostor), /owned/);
  }
  // Ownership is not revocation: retaining an old asset intentionally retains its generation.
  assert.equal(Buffer.from(before.subarray(32, 64)).toString('hex'), first.sourceGeneration);
  assert.notDeepEqual(createReliefLodGpuPacket(second), before);
});

test('authenticated raw-F64 statistics are structural claims, not recomputed runtime proof', async () => {
  const asset = await createReliefLodAsset(source(), { levelIndex: 1 });
  const bytes = asset.bytes, view = new DataView(bytes.buffer);
  assert.ok(view.getFloat64(136, true) > 0);
  for (const offset of [128, 136, 144, 152]) view.setFloat64(offset, 0, true);
  const start = view.getUint32(44, true), count = view.getUint32(48, true);
  for (let i = 0; i < count; i++) view.setFloat64(start + i * 8, 0, true);
  // A trusted producer can lie about residuals. The decoder lacks original heights
  // and cannot independently prove source fidelity, WGSL-f32 error, seams or roots.
  const decoded = await decodeReliefLodAsset(bytes, authenticated(asset, bytes));
  assert.equal(decoded.errorBoundM, 0);
  assert.equal(decoded.model, 'bilinear-f64-normalized-v1');
  assert.equal(decoded.samplerAbi, 'air-lod-normalized-f32-v1');
  assert.ok(createReliefLodGpuPacket(decoded).length > 64);
});

test('L0 independently binds raw height bytes to the original generation', async () => {
  const asset = await createReliefLodAsset({ width: 2, height: 2,
    heights: new Float32Array([1, 2, 3, 4]) });
  const bytes = asset.bytes;
  // Rehash the artifact, retaining a structurally valid height envelope and the
  // old source identity. Only the independent L0 payload digest rejects this.
  new DataView(bytes.buffer).setFloat32(256, 2, true);
  await assert.rejects(decodeReliefLodAsset(bytes, authenticated(asset, bytes)), /source identity/);
  const decoded = await decode(asset);
  assert.deepEqual(decoded.heights, new Float32Array([1, 2, 3, 4]));
});

test('L0 raw identity includes the sign bit of zero', async () => {
  const asset = await createReliefLodAsset({ width: 2, height: 2,
    heights: new Float32Array([0, 1, 2, 3]) });
  const bytes = asset.bytes;
  new DataView(bytes.buffer).setFloat32(256, -0, true);
  await assert.rejects(decodeReliefLodAsset(bytes, authenticated(asset, bytes)), /source identity/);
});

test('coarse residual plus roundoff must fit global error, including equality', async () => {
  const asset = await createReliefLodAsset(source(), { levelIndex: 1 });
  const bytes = asset.bytes, view = new DataView(bytes.buffer);
  view.setFloat64(128, 2, true);
  view.setFloat64(136, 1, true);
  view.setFloat64(144, 1, true);
  view.setFloat64(152, 0, true);
  const start = view.getUint32(44, true), count = view.getUint32(48, true);
  for (let i = 0; i < count; i++) view.setFloat64(start + i * 8, 1, true);
  // Internal consistency only: these synthetic coarse statistics do not prove
  // the actual source residual. Equality at both requested limits is permitted.
  const decoded = await decodeReliefLodAsset(bytes, authenticated(asset, bytes));
  assert.equal(decoded.measuredResidualM + decoded.roundoffMarginM, decoded.errorBoundM);
  assert.ok(decoded.cellErrorBoundsM.every(n => n === decoded.roundoffMarginM));
  view.setFloat64(136, 2, true); // Each term fits individually; their sum does not.
  await assert.rejects(decodeReliefLodAsset(bytes, authenticated(asset, bytes)), /statistics/);
});

test('coarse cell error cannot undercut its declared roundoff margin', async () => {
  const asset = await createReliefLodAsset(source(), { levelIndex: 1 });
  const bytes = asset.bytes, view = new DataView(bytes.buffer);
  assert.ok(view.getFloat64(144, true) > 0);
  view.setFloat64(view.getUint32(44, true), 0, true);
  await assert.rejects(decodeReliefLodAsset(bytes, authenticated(asset, bytes)), /bounds/);
});
