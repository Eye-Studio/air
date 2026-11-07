import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeReliefTileWork } from '../tools/relief-tile-work.mjs';

function halfInteger(n) {
  assert.ok(Number.isInteger(n) && n >= 0 && n <= 2048);
  if (!n) return 0;
  const e = Math.floor(Math.log2(n));
  return ((e + 15) << 10) | ((n / 2 ** e - 1) * 1024);
}
function pixels(tuples) {
  const bytes = Buffer.alloc(tuples.length * 8);
  tuples.forEach((p, i) => p.forEach((n, k) => bytes.writeUInt16LE(halfInteger(n), i * 8 + k * 2)));
  return bytes;
}
function fixture() {
  const expand = pixels([[0, 0, 0, 1], [2, 1, 3, 1], [3, 0, 5, 2],
    [4, 1, 3, 1], [5, 0, 5, 1], [6, 2, 3, 2]]);
  const solar = pixels(Array.from({ length: 6 }, (_, i) => [i + 1, 0, 1, i + 1]));
  const scopes = pixels([[1, 0, 0, 0], [0, 2, 0, 0], [0, 0, 3, 0],
    [0, 0, 0, 4], [1, 1, 1, 2], [2, 1, 2, 1]]);
  return { expand, solar, scopes, width: 3, height: 2,
    tiles: [{ x: 0, y: 0, width: 2, height: 2, meta: { label: 'main' } },
      { x: 2, y: 0, width: 1, height: 1 }, { x: 2, y: 1, width: 1, height: 1 }] };
}

test('nonorigin and partial-edge crops retain order, exact counts and per-pixel scopes', () => {
  const result = analyzeReliefTileWork(fixture());
  assert.equal(result.performanceAccepted, false);
  assert.match(result.limits, /not timing/);
  assert.equal(result.full.expand.totalSteps, 20);
  assert.equal(result.full.expand.totalRetries, 4);
  assert.equal(result.full.expand.rootCalls.rays, 5);
  assert.equal(result.full.solar.totalSteps, 21);
  assert.equal(result.full.solar.rootCalls, 6);
  assert.deepEqual(result.full.scopes.totals, [4, 4, 6, 7]);
  assert.deepEqual(result.tiles.map(r => r.tileIndex), [0, 1, 2]);
  assert.deepEqual(result.tiles.map(r => r.expand.totalSteps), [11, 3, 6]);
  assert.deepEqual(result.tiles.map(r => r.solar.totalSteps), [12, 3, 6]);
  assert.deepEqual(result.tiles[2].scopes.totals, [2, 1, 2, 1]);
  assert.ok(result.tiles.every(r => r.scopes.perPixelReferenceMatched));
});

test('caller bytes and nested metadata remain unchanged and returned metadata is detached', () => {
  const input = fixture(), before = structuredClone(input.tiles);
  const byteCopies = ['expand', 'solar', 'scopes'].map(key => Buffer.from(input[key]));
  const result = analyzeReliefTileWork(input);
  assert.deepEqual(input.tiles, before);
  ['expand', 'solar', 'scopes'].forEach((key, i) => assert.deepEqual(input[key], byteCopies[i]));
  input.tiles[0].meta.label = 'caller';
  assert.equal(result.tiles[0].tile.meta.label, 'main');
  result.tiles[0].tile.meta.label = 'result';
  assert.equal(input.tiles[0].meta.label, 'caller');
});

test('overlap, holes, sparse arrays, invalid bounds and excessive tile areas reject', () => {
  const badTiles = [[], new Array(2), Array(4097).fill({}),
    [{ x: 0, y: 0, width: 3, height: 2 }, { x: 2, y: 1, width: 1, height: 1 }],
    [{ x: 0, y: 0, width: 2, height: 2 }],
    [{ x: -1, y: 0, width: 3, height: 2 }],
    [{ x: 0, y: 0, width: 4, height: 2 }],
    [{ x: 0, y: 0, width: 3, height: 0 }],
    [{ x: 0.5, y: 0, width: 3, height: 2 }],
    [{ x: 0, y: Number.MAX_SAFE_INTEGER, width: 3, height: 2 }]];
  for (const tiles of badTiles) assert.throws(() => analyzeReliefTileWork({ ...fixture(), tiles }));
  const bytes = Buffer.alloc(257 * 256 * 8);
  assert.throws(() => analyzeReliefTileWork({ expand: bytes, solar: bytes, scopes: bytes,
    width: 257, height: 256, tiles: [{ x: 0, y: 0, width: 257, height: 256 }] }), /rectangle/);
});

test('nonshared exact Buffer extents and bounded integer frame dimensions are mandatory', () => {
  for (const key of ['expand', 'solar', 'scopes']) {
    for (const bytes of [Buffer.alloc(47), Buffer.alloc(49), new Uint8Array(48),
      Buffer.from(new SharedArrayBuffer(48))]) {
      assert.throws(() => analyzeReliefTileWork({ ...fixture(), [key]: bytes }), /Buffer extent/);
    }
  }
  for (const width of [0, -1, 1.5, NaN, Infinity, 16_777_217, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => analyzeReliefTileWork({ ...fixture(), width }));
  }
});

test('per-pixel scopes cannot hide disagreement behind equal global totals', () => {
  const input = fixture();
  input.scopes = pixels([[0, 2, 0, 0], [1, 0, 0, 0], [0, 0, 3, 0],
    [0, 0, 0, 4], [1, 1, 1, 2], [2, 1, 2, 1]]);
  assert.throws(() => analyzeReliefTileWork(input), /scope\/reference step mismatch/);
});

test('invalid counter channels still fail in the existing decoders', () => {
  for (const key of ['expand', 'solar', 'scopes']) {
    const input = fixture();
    input[key].writeUInt16LE(0x7e00, 0);
    assert.throws(() => analyzeReliefTileWork(input), /Invalid/);
  }
});
